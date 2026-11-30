// The converter (app/relay/convert.ts) on payloads recorded from the server
// (test/fixtures/payloads.json, written by test/support/record.ts): a deferred fragment,
// streamed items, @defer nested inside @stream, errors in a deferred fragment and in a streamed
// item, and completion. The first test checks that the recordings are still what the server
// sends; the last ones run a real Relay environment on the converted payloads.
import { readFileSync, writeFileSync } from "node:fs";

import { Environment, fetchQuery, Network, RecordSource, Store } from "relay-runtime";
import type { GraphQLSingularResponse, PayloadError } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isJsonObject, parseJson, toRelayPayloads } from "../app/relay/convert.ts";
import type { JsonValue } from "../app/relay/convert.ts";
import { createFetch } from "../app/relay/fetchGraphQL.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";
import { toGlobalId } from "../src/schema/Node.ts";
import { failingSchema } from "./support/failing.ts";
import { persistedDocuments } from "../src/host/persisted.ts";
import { FAILING, NAMES, RECORDED, record } from "./support/record.ts";
import type { QueryName } from "./support/record.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const fixturesFile = new URL("fixtures/payloads.json", import.meta.url);
const recording = process.env["RECORD_PAYLOADS"] === "1";

type Fixtures = Record<QueryName, Array<JsonValue>>;

const readFixtures = (): Fixtures => {
  const parsed = parseJson(readFileSync(fixturesFile, "utf8"));
  if (!isJsonObject(parsed)) {
    throw new Error("test/fixtures/payloads.json is not an object");
  }
  const partsOf = (name: QueryName): Array<JsonValue> => {
    const parts = parsed[name];
    if (!Array.isArray(parts)) {
      throw new Error(`test/fixtures/payloads.json has no ${name}`);
    }
    return parts.map((part: JsonValue) => part);
  };
  return {
    deferred: partsOf("deferred"),
    streamed: partsOf("streamed"),
    nested: partsOf("nested"),
    failing: partsOf("failing"),
    deferredError: partsOf("deferredError"),
    streamedError: partsOf("streamedError"),
  };
};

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
    doneAt: converted.findIndex((part) => part.done),
  };
};

let served: Served;
/** A server of failingSchema(): Page.readingTime and the second Section.text fail. */
let failing: Served;

/** The origin a query is recorded from. */
const originOf = (name: QueryName) => (FAILING.has(name) ? failing : served).origin;

beforeAll(async () => {
  const documents = { ...persistedDocuments(), ...RECORDED };
  served = await serve({ documents });
  failing = await serve({ schema: failingSchema(), documents });
  if (recording) {
    const fixtures: Record<string, Array<JsonValue>> = {};
    for (const name of NAMES) {
      fixtures[name] = await record(originOf(name), name);
    }
    writeFileSync(fixturesFile, `${JSON.stringify(fixtures, null, 2)}\n`);
  }
});

afterAll(async () => {
  await served.close();
  await failing.close();
});

describe("the recorded payloads", () => {
  it.each(NAMES)("are what the server sends now: %s", async (name) => {
    const live = await record(originOf(name), name);
    // Timing may group payloads into parts differently; the payloads themselves may not differ.
    expect(sortedPayloads(live)).toEqual(sortedPayloads(readFixtures()[name]));
  });
});

describe("toRelayPayloads", () => {
  it("unwraps a deferred fragment into a payload with its label and path", () => {
    const { payloads, doneAt } = convertAll(readFixtures().deferred);
    expect(payloads).toEqual([
      { data: { page: { title: "Relay" } } },
      { data: { readingTime: "1 min read" }, label: "time", path: ["page"] },
    ]);
    expect(doneAt).toBe(readFixtures().deferred.length - 1);
  });

  it("splits streamed items into one payload per item, each with its own path", () => {
    const { payloads } = convertAll(readFixtures().streamed);
    expect(payloads).toEqual([
      { data: { page: { sections: [] } } },
      {
        data: {
          heading: "Node",
          text: "Every record has a global id, refetched through node(id:).",
        },
        label: "sections",
        path: ["page", "sections", 0],
      },
      {
        data: { heading: "Defer", text: "Slow fields arrive after the first payload." },
        label: "sections",
        path: ["page", "sections", 1],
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
    const { payloads } = convertAll(readFixtures().nested);
    expect(payloads[0]).toEqual({ data: { page: { sections: [{ heading: "Install" }] } } });
    const details = payloads.filter((payload) => labelOf(payload) === "detail");
    expect(details).toEqual([
      {
        data: { detail: "/docs/getting-started#section-1" },
        label: "detail",
        path: ["page", "sections", 0],
      },
      {
        data: { detail: "/docs/getting-started#section-2" },
        label: "detail",
        path: ["page", "sections", 1],
      },
      {
        data: { detail: "/docs/getting-started#section-3" },
        label: "detail",
        path: ["page", "sections", 2],
      },
    ]);
    const items = payloads.filter((payload) => labelOf(payload) === "sections");
    expect(items).toMatchObject([
      { path: ["page", "sections", 1] },
      { path: ["page", "sections", 2] },
    ]);
  });

  it("keeps an error in a deferred fragment on that fragment's payload", () => {
    const { payloads } = convertAll(readFixtures().failing);
    expect(payloads[0]).toEqual({ data: { page: { title: "Relay" } } });
    const missing = payloads.find((payload) => labelOf(payload) === "missing");
    expect(missing).toMatchObject({ data: { node: null }, label: "missing", path: [] });
    expect(errorsOf(missing)?.map((error) => error.message)).toEqual([
      "No record has the id bm8tc3VjaDppZA",
    ]);
    expect(errorsOf(missing)?.[0]?.path).toEqual(["node"]);
  });

  it("rebases an error in a deferred fragment onto the fragment's path", () => {
    const { payloads } = convertAll(readFixtures().deferredError);
    // On the wire: path ["page"], and the error at ["page", "readingTime"]. Relay reads a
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
      path: ["page"],
    });
  });

  it("rebases an error in a streamed item onto that item's path", () => {
    const { payloads } = convertAll(readFixtures().streamedError);
    expect(errorsOf(payloads[1])).toBeUndefined();
    // On the wire: the item at ["page", "sections", 1], the error at [..., 1, "text"].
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
      path: ["page", "sections", 1],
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

  it("turns hasNext: false into completion, also on a part with nothing left", () => {
    for (const parts of Object.values(readFixtures())) {
      const converted = parts.map((part) => toRelayPayloads(part));
      expect(converted.map((part) => part.done)).toEqual(
        converted.map((_, index) => index === parts.length - 1),
      );
    }
    expect(toRelayPayloads({ hasNext: false })).toEqual({ payloads: [], done: true });
    // A single result (no incremental delivery) is complete at once.
    expect(toRelayPayloads({ data: { page: null } })).toEqual({
      payloads: [{ data: { page: null } }],
      done: true,
    });
  });
});

/** Runs `pageQuery` on a real Relay environment, over the app's fetch function, to its end. */
const runPageQuery = async (origin: string) => {
  const environment = new Environment({
    network: Network.create(createFetch({ url: `${origin}/graphql` })),
    store: new Store(new RecordSource()),
  });
  await new Promise<void>((resolve, reject) => {
    fetchQuery(environment, pageQuery, { slug: "relay" }).subscribe({
      complete: resolve,
      error: reject,
    });
  });
  return environment.getStore().getSource();
};

/** The field errors Relay stored on record `id`, by field. */
const fieldErrorsOf = (
  source: ReturnType<Store["getSource"]>,
  id: string,
): Record<string, ReadonlyArray<PayloadError>> | undefined => {
  const record = source.get(id);
  const errors: unknown = record?.["__errors"];
  return typeof errors === "object" && errors !== null
    ? Object.fromEntries(Object.entries(errors))
    : undefined;
};

describe("a real Relay environment", () => {
  it("keeps the field errors of a deferred fragment and of a streamed item", async () => {
    const source = await runPageQuery(failing.origin);
    const page = toGlobalId("Page", "relay");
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
    const source = await runPageQuery(served.origin);
    const page = toGlobalId("Page", "relay");
    expect(fieldErrorsOf(source, page)).toBeUndefined();
    expect(source.get(page)?.["readingTime"]).toBe("1 min read");
  });
});
