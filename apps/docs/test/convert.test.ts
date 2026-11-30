// The 2022 converter (app/relay/convert.ts), the fallback, on payloads recorded from the server in
// the 2022 format (test/fixtures/payloads.json, written by test/support/record.ts): a deferred
// fragment, streamed items, @defer nested inside @stream, errors in a deferred fragment and in a
// streamed item, a deferred fragment that fails as a whole (data: null), and completion. The
// first test checks that the recordings are still what the server sends; the last ones run a
// real Relay environment on the converted payloads. graphql 17's format, which the app asks for,
// is test/convertV02.test.ts.
import type { GraphQLSingularResponse } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { toRelayPayloads } from "../app/relay/convert.ts";
import type { JsonValue } from "../app/relay/convert.ts";
import { ACCEPT_2022 } from "../app/relay/fetchGraphQL.ts";
import abstract_body from "../src/generated/relay-test/abstract_body.graphql.ts";
import abstract_readingTime from "../src/generated/relay-test/abstract_readingTime.graphql.ts";
import abstractQuery from "../src/generated/relay-test/abstractQuery.graphql.ts";
import nullItemQuery from "../src/generated/relay-test/nullItemQuery.graphql.ts";
import { toGlobalId } from "../src/schema/Node.ts";
import { NAMES, readFixtures, record, recordAll, startRecorders } from "./support/record.ts";
import type { Recorders } from "./support/record.ts";
import { feedQuery, fieldErrorsOf, runPageQuery, sectionsOf } from "./support/relay.ts";

const FORMAT = "deferSpec=20220824";
const recording = process.env["RECORD_PAYLOADS"] === "1";

/** A payload's label, if it has one (an incremental payload). */
const labelOf = (payload: GraphQLSingularResponse) =>
  "label" in payload ? payload.label : undefined;

/** The errors of a payload, if it has any. */
const errorsOf = (payload: GraphQLSingularResponse | undefined) =>
  payload !== undefined && "errors" in payload ? payload.errors : undefined;

/** Every converted payload of `parts` as JSON text, in a fixed order. */
const sortedPayloads = (parts: Array<JsonValue>) =>
  convertAll(parts)
    .payloads.map((payload) => JSON.stringify(payload))
    .toSorted();

/** Every Relay payload of a recorded response, and the index of the part that said done. */
const convertAll = (parts: Array<JsonValue>) => {
  const converted = parts.map((part) => toRelayPayloads(part));
  return {
    payloads: converted.flatMap((part) => part.payloads),
    failures: converted.flatMap((part) => part.failures),
    doneAt: converted.findIndex((part) => part.done),
  };
};

let recorders: Recorders;

beforeAll(async () => {
  recorders = await startRecorders();
  if (recording) {
    await recordAll(recorders, FORMAT);
  }
});

afterAll(async () => {
  await recorders.close();
});

const readFixtures2022 = () => readFixtures(FORMAT);

describe("the recorded payloads", () => {
  it.each(NAMES)("are what the server sends now: %s", async (name) => {
    const live = await record(recorders.originOf(name), name, FORMAT);
    // Timing may group payloads into parts differently; the payloads themselves may not differ.
    expect(sortedPayloads(live)).toEqual(sortedPayloads(readFixtures2022()[name]));
  });
});

describe("toRelayPayloads", () => {
  it("unwraps a deferred fragment into a payload with its label and path", () => {
    const { payloads, doneAt } = convertAll(readFixtures2022().deferred);
    expect(payloads).toEqual([
      { data: { fixturePage: { title: "Relay" } } },
      { data: { readingTime: "1 min read" }, label: "time", path: ["fixturePage"] },
    ]);
    expect(doneAt).toBe(readFixtures2022().deferred.length - 1);
  });

  it("splits streamed items into one payload per item, each with its own path", () => {
    const { payloads } = convertAll(readFixtures2022().streamed);
    expect(payloads).toEqual([
      { data: { fixturePage: { sections: [] } } },
      {
        data: {
          heading: "Node",
          text: "Every record has a global id, refetched through node(id:).",
        },
        label: "sections",
        path: ["fixturePage", "sections", 0],
      },
      {
        data: { heading: "Defer", text: "Slow fields arrive after the first payload." },
        label: "sections",
        path: ["fixturePage", "sections", 1],
      },
    ]);
  });

  it("keeps a chunk of several items apart, each at its own index", () => {
    const { payloads } = toRelayPayloads({
      incremental: [{ items: [{ n: 1 }, { n: 2 }], path: ["list", 3], label: "s" }],
      hasNext: true,
    });
    expect(payloads).toEqual([
      { data: { n: 1 }, label: "s", path: ["list", 3] },
      { data: { n: 2 }, label: "s", path: ["list", 4] },
    ]);
  });

  it("converts @defer nested inside @stream: the detail's path goes through the item", () => {
    const { payloads } = convertAll(readFixtures2022().nested);
    expect(payloads[0]).toEqual({ data: { fixturePage: { sections: [{ heading: "Install" }] } } });
    const details = payloads.filter((payload) => labelOf(payload) === "detail");
    expect(details).toEqual([
      {
        data: { detail: "/fixture/getting-started#section-1" },
        label: "detail",
        path: ["fixturePage", "sections", 0],
      },
      {
        data: { detail: "/fixture/getting-started#section-2" },
        label: "detail",
        path: ["fixturePage", "sections", 1],
      },
      {
        data: { detail: "/fixture/getting-started#section-3" },
        label: "detail",
        path: ["fixturePage", "sections", 2],
      },
    ]);
    const items = payloads.filter((payload) => labelOf(payload) === "sections");
    expect(items).toMatchObject([
      { path: ["fixturePage", "sections", 1] },
      { path: ["fixturePage", "sections", 2] },
    ]);
  });

  it("keeps an error in a deferred fragment on that fragment's payload", () => {
    const { payloads } = convertAll(readFixtures2022().failing);
    expect(payloads[0]).toEqual({ data: { fixturePage: { title: "Relay" } } });
    const missing = payloads.find((payload) => labelOf(payload) === "missing");
    expect(missing).toMatchObject({ data: { node: null }, label: "missing", path: [] });
    expect(errorsOf(missing)?.map((error) => error.message)).toEqual([
      "No record has the id bm8tc3VjaDppZA",
    ]);
    expect(errorsOf(missing)?.[0]?.path).toEqual(["node"]);
  });

  it("rebases an error in a deferred fragment onto the fragment's path", () => {
    const { payloads } = convertAll(readFixtures2022().deferredError);
    // On the wire: path ["fixturePage"], and the error at ["fixturePage", "readingTime"]. Relay reads a
    // payload's errors relative to its data, so the error is at ["readingTime"].
    expect(payloads[1]).toEqual({
      data: { readingTime: null },
      errors: [
        {
          message: "Unexpected error.",
          locations: [{ line: 4, column: 35 }],
          path: ["readingTime"],
        },
      ],
      label: "time",
      path: ["fixturePage"],
    });
  });

  it("rebases an error in a streamed item onto that item's path", () => {
    const { payloads } = convertAll(readFixtures2022().streamedError);
    expect(errorsOf(payloads[1])).toBeUndefined();
    // On the wire: the item at ["fixturePage", "sections", 1], the error at [..., 1, "text"].
    expect(payloads[2]).toEqual({
      data: { heading: "Defer", text: null },
      errors: [
        {
          message: "Unexpected error.",
          locations: [{ line: 3, column: 70 }],
          path: ["text"],
        },
      ],
      label: "sections",
      path: ["fixturePage", "sections", 1],
    });
  });

  it("gives each error of a chunk to its item, and the others to the first item", () => {
    const { payloads } = toRelayPayloads({
      incremental: [
        {
          items: [{ a: null }, { b: null }, { c: 1 }],
          path: ["list", 3],
          label: "s",
          errors: [
            { message: "b", path: ["list", 4, "b"] },
            { message: "a", path: ["list", 3, "a"] },
            { message: "no path" },
            { message: "elsewhere", path: ["other", 0] },
            { message: "past the chunk", path: ["list", 9, "x"] },
          ],
          extensions: { cost: 1 },
        },
      ],
      hasNext: true,
    });
    expect(payloads).toEqual([
      {
        data: { a: null },
        errors: [
          { message: "a", path: ["a"] },
          { message: "no path" },
          { message: "elsewhere", path: ["other", 0] },
          { message: "past the chunk", path: ["list", 9, "x"] },
        ],
        extensions: { cost: 1 },
        label: "s",
        path: ["list", 3],
      },
      { data: { b: null }, errors: [{ message: "b", path: ["b"] }], label: "s", path: ["list", 4] },
      { data: { c: 1 }, label: "s", path: ["list", 5] },
    ]);
  });

  it("turns a deferred fragment that failed (data: null) into a payload with data, after the part's patches", () => {
    const { payloads, failures } = convertAll(readFixtures2022().failedDetail);
    // On the wire, one part holds the first streamed section and its failed detail fragment.
    const part = readFixtures2022().failedDetail.find((recorded) =>
      JSON.stringify(recorded).includes('"data":null'),
    );
    expect(part).toMatchObject({
      incremental: [
        { items: [{ heading: "Node" }] },
        { data: null, errors: [{ path: ["fixturePage", "sections", 0, "detail"] }] },
      ],
    });
    const failed = toRelayPayloads(part ?? null).payloads;
    expect(failed.map(labelOf)).toEqual([
      "fixtureQuery$stream$sections",
      "fixtureQuery$defer$fixture_sectionDetail",
    ]);
    expect(failed[1]).toEqual({
      data: { detail: null },
      errors: [
        { message: "Unexpected error.", locations: [{ line: 22, column: 3 }], path: ["detail"] },
      ],
      label: "fixtureQuery$defer$fixture_sectionDetail",
      path: ["fixturePage", "sections", 0],
    });
    expect(
      payloads.filter((payload) => labelOf(payload) === "fixtureQuery$defer$fixture_sectionDetail"),
    ).toHaveLength(2);
    expect(failures).toEqual([
      {
        label: "fixtureQuery$defer$fixture_sectionDetail",
        path: ["fixturePage", "sections", 0],
        errors: [expect.objectContaining({ path: ["fixturePage", "sections", 0, "detail"] })],
      },
    ]);
  });

  it("keeps a failed fragment's extensions on its payload", () => {
    const { payloads } = toRelayPayloads({
      hasNext: true,
      incremental: [
        {
          data: null,
          path: ["fixturePage"],
          label: "time",
          errors: [{ message: "Unexpected error.", path: ["fixturePage", "readingTime"] }],
          extensions: { cost: 3 },
        },
      ],
    });
    expect(payloads).toEqual([
      {
        data: { readingTime: null },
        errors: [{ message: "Unexpected error.", path: ["readingTime"] }],
        extensions: { cost: 3 },
        label: "time",
        path: ["fixturePage"],
      },
    ]);
  });

  it("turns hasNext: false into completion, also on a part with nothing left", () => {
    for (const parts of Object.values(readFixtures2022())) {
      const converted = parts.map((part) => toRelayPayloads(part));
      expect(converted.map((part) => part.done)).toEqual(
        converted.map((_, index) => index === parts.length - 1),
      );
    }
    expect(toRelayPayloads({ hasNext: false })).toEqual({ payloads: [], failures: [], done: true });
    // A single result (no incremental delivery) is complete at once.
    expect(toRelayPayloads({ data: { fixturePage: null } })).toEqual({
      payloads: [{ data: { fixturePage: null } }],
      failures: [],
      done: true,
    });
  });
});

describe("a real Relay environment, on the 2022 format", () => {
  it("keeps the field errors of a deferred fragment and of a streamed item", async () => {
    const source = await runPageQuery(recorders.originOf("deferredError"), ACCEPT_2022);
    const page = toGlobalId("FixturePage", "relay");
    // Relay stores each error under its field, without the path it was found by.
    expect(fieldErrorsOf(source, page)).toEqual({
      readingTime: [expect.objectContaining({ message: "Unexpected error." })],
    });
    // A streamed Section has no id: Relay names it after its parent, field and index.
    expect(fieldErrorsOf(source, `client:${page}:sections:0`)).toBeUndefined();
    expect(fieldErrorsOf(source, `client:${page}:sections:1`)).toEqual({
      text: [expect.objectContaining({ message: "Unexpected error." })],
    });
  });

  it("stores no field error when nothing fails", async () => {
    const source = await runPageQuery(recorders.originOf("deferred"), ACCEPT_2022);
    const page = toGlobalId("FixturePage", "relay");
    expect(fieldErrorsOf(source, page)).toBeUndefined();
    expect(source.get(page)?.["readingTime"]).toBe("1 min read");
  });

  it("keeps running past a deferred fragment that failed, and stores its error on its field", async () => {
    const source = await runPageQuery(recorders.originOf("failedDetail"), ACCEPT_2022);
    const page = toGlobalId("FixturePage", "relay");
    expect(fieldErrorsOf(source, `client:${page}:sections:0`)).toEqual({
      detail: [expect.objectContaining({ message: "Unexpected error." })],
    });
    // The rest of the response was applied: the second section and its detail.
    expect(source.get(`client:${page}:sections:1`)?.["detail"]).toBe("/fixture/relay#section-2");
  });

  it("fed a recorded fragment that fails above an abstract object: the failure nulls that object, and a later sibling is stored", () => {
    // abstractQuery (test/relay/abstract.ts): abstract_readingTime fails at node.readingTime, the
    // null reaching the node (a Node, abstract), then the fragment; abstract_body comes later.
    const fed = feedQuery(abstractQuery, {});
    for (const part of readFixtures2022().failedAbstract) {
      for (const payload of toRelayPayloads(part).payloads) {
        fed.next(payload);
      }
    }
    fed.complete();
    expect(fed.events.filter((event) => event !== "next")).toEqual(["complete"]);
    const source = fed.environment.getStore().getSource();
    // The node is null, not an object made without its __typename.
    expect(source.get("client:root")?.['node(id:"Rml4dHVyZVBhZ2U6cmVsYXk")']).toBeNull();
    // The component sees the failure on the node, with the path below it the error came by.
    expect(fed.read(abstract_readingTime, "client:root")).toEqual({
      node: { ok: false, errors: [{ path: ["readingTime"] }] },
    });
    expect(fed.read(abstract_body, "client:root")).toEqual({
      fixturePage: { body: expect.stringContaining("Relay") },
    });
  });
  it("fed a recorded stream with a null item between two objects: the later item is stored at its own index, the null's index holds no record, and the operation runs to its end", () => {
    // nullItemQuery (test/relay/nullItem.ts) streams three sections; the second is null, with
    // the field error that nulled it.
    const fed = feedQuery(nullItemQuery, {});
    const failures = [];
    for (const part of readFixtures2022().nullItem) {
      const converted = toRelayPayloads(part);
      failures.push(...converted.failures);
      for (const payload of converted.payloads) {
        fed.next(payload);
      }
    }
    fed.complete();
    expect(fed.events.filter((event) => event !== "next")).toEqual(["complete"]);
    const page = toGlobalId("FixturePage", "getting-started");
    const source = fed.environment.getStore().getSource();
    expect(source.get(`client:${page}:sections:0`)?.["heading"]).toBe("Install");
    expect(source.get(`client:${page}:sections:1`)).toBeUndefined();
    expect(source.get(`client:${page}:sections:2`)?.["heading"]).toBe("Serve");
    // The list keeps the positions: three slots, the second empty.
    const snapshot = fed.environment.lookup(fed.operation.fragment);
    expect(snapshot.isMissingData).toBe(false);
    const sections = sectionsOf(snapshot.data);
    expect(sections).toHaveLength(3);
    expect(Object.keys(sections)).toEqual(["0", "2"]);
    // The null item's error is reported to the caller.
    expect(failures).toEqual([
      {
        label: "nullItemQuery$stream$sections",
        path: ["fixturePage", "sections", 1],
        errors: [expect.objectContaining({ path: ["fixturePage", "sections", 1, "heading"] })],
      },
    ]);
  });
});
