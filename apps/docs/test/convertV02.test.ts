// The converter of the standard incremental format (app/relay/convertV02.ts, docs/plan.html D2), on payloads
// recorded from the server (test/fixtures/payloads-v0.2.json, written by test/support/record.ts)
// and on graphql 17.1's own output for shapes the docs schema cannot produce (a field selected
// both deferred and not, a subPath, two fragments completing in one part, a stream whose source
// fails). The last tests run a real Relay environment: over the app's fetch function, and fed a
// recorded part that holds a failed fragment and a successful sibling.
import {
  buildSchema,
  experimentalExecuteIncrementally,
  GraphQLDeferDirective,
  GraphQLSchema,
  GraphQLStreamDirective,
  parse,
} from "graphql";
import type { ExecutionArgs } from "graphql";
import type { ConcreteRequest, GraphQLSingularResponse, Variables } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isJsonList, isJsonObject, parseJson } from "../app/relay/convert.ts";
import type { JsonObject, JsonValue } from "../app/relay/convert.ts";
import { createConverter } from "../app/relay/convertV02.ts";
import { ACCEPT_V02, converterFor } from "../app/relay/fetchGraphQL.ts";
import fixture_sectionDetail from "../src/generated/relay-test/fixture_sectionDetail.graphql.ts";
import fixtureQuery from "../src/generated/relay-test/fixtureQuery.graphql.ts";
import abstract_body from "../src/generated/relay-test/abstract_body.graphql.ts";
import abstract_readingTime from "../src/generated/relay-test/abstract_readingTime.graphql.ts";
import abstractQuery from "../src/generated/relay-test/abstractQuery.graphql.ts";
import nullItemQuery from "../src/generated/relay-test/nullItemQuery.graphql.ts";
import siblingsQuery from "../src/generated/relay-test/siblingsQuery.graphql.ts";
import siblings_body from "../src/generated/relay-test/siblings_body.graphql.ts";
import siblings_readingTime from "../src/generated/relay-test/siblings_readingTime.graphql.ts";
import { toGlobalId } from "../src/schema/Node.ts";
import {
  NAMES,
  readFixtures,
  readSiblings,
  record,
  recordAll,
  startRecorders,
} from "./support/record.ts";
import type { QueryName, Recorders } from "./support/record.ts";
import { feedQuery, fieldErrorsOf, runPageQuery, sectionsOf } from "./support/relay.ts";

const recording = process.env["RECORD_PAYLOADS"] === "1";

/** Every Relay payload of a response's parts, through one converter, and what failed. */
const convertAll = (parts: ReadonlyArray<JsonValue>) => {
  const convert = createConverter();
  const converted = parts.map((part) => convert(part));
  return {
    payloads: converted.flatMap((part) => part.payloads),
    failures: converted.flatMap((part) => part.failures),
    doneAt: converted.findIndex((part) => part.done),
  };
};

/** Every converted payload of `parts` as JSON text, in a fixed order. */
const sortedPayloads = (parts: ReadonlyArray<JsonValue>) =>
  convertAll(parts)
    .payloads.map((payload) => JSON.stringify(payload))
    .toSorted();

const labelOf = (payload: GraphQLSingularResponse | undefined) =>
  payload !== undefined && "label" in payload ? payload.label : undefined;

let recorders: Recorders;

beforeAll(async () => {
  recorders = await startRecorders();
  if (recording) {
    await recordAll(recorders);
  }
});

afterAll(async () => {
  await recorders.close();
});

const fixtures = () => readFixtures();

/** graphql 17.1's own parts for `query` on `sdl` (with `root`), as they go on the wire. */
const ownParts = async (
  sdl: string,
  root: ExecutionArgs["rootValue"],
  query: string,
): Promise<Array<JsonValue>> => {
  const config = buildSchema(sdl).toConfig();
  const schema = new GraphQLSchema({
    ...config,
    directives: [...config.directives, GraphQLDeferDirective, GraphQLStreamDirective],
  });
  const result = await experimentalExecuteIncrementally({
    schema,
    document: parse(query),
    rootValue: root,
  });
  const parts: Array<JsonValue> = [];
  if ("initialResult" in result) {
    parts.push(parseJson(JSON.stringify(result.initialResult)));
    for await (const part of result.subsequentResults) {
      parts.push(parseJson(JSON.stringify(part)));
    }
  }
  return parts;
};

/**
 * The Relay operations the app-shaped recordings are of. The others are the test's own queries,
 * which Relay never compiled.
 */
const OPERATIONS: Partial<Record<QueryName, readonly [ConcreteRequest, Variables]>> = {
  failedFragment: [fixtureQuery, { slug: "relay" }],
  failedDetail: [fixtureQuery, { slug: "relay" }],
  failedSibling: [siblingsQuery, {}],
  failedAbstract: [abstractQuery, {}],
  nullItem: [nullItemQuery, {}],
};

/** What Relay stores once it is fed every converted payload of `parts`, for `operation`. */
const storedBy = (
  [query, variables]: readonly [ConcreteRequest, Variables],
  parts: ReadonlyArray<JsonValue>,
) => {
  const fed = feedQuery(query, variables);
  const convert = createConverter();
  for (const part of parts) {
    for (const payload of convert(part).payloads) {
      fed.next(payload);
    }
  }
  fed.complete();
  return fed.environment.getStore().getSource().toJSON();
};

/** The list at `key` of a part, or none. */
const listOf = (part: JsonObject, key: string): ReadonlyArray<JsonValue> => {
  const list = part[key];
  return isJsonList(list) ? list : [];
};

/** `parts` with the part at `index` and the next one sent as one part, as a server may group them. */
const grouped = (parts: ReadonlyArray<JsonValue>, index: number): Array<JsonValue> => {
  const [first, second] = [parts[index], parts[index + 1]];
  if (!isJsonObject(first) || !isJsonObject(second)) {
    throw new Error(`No parts at ${index} and ${index + 1}`);
  }
  const lists = ["pending", "incremental", "completed"].flatMap(
    (key): Array<[string, JsonValue]> => {
      const list = [...listOf(first, key), ...listOf(second, key)];
      return list.length === 0 ? [] : [[key, list]];
    },
  );
  const one: JsonValue = Object.fromEntries([["hasNext", second["hasNext"] ?? false], ...lists]);
  return [...parts.slice(0, index), one, ...parts.slice(index + 2)];
};

describe("the recorded payloads", () => {
  it.each(NAMES)("are what the server sends now: %s", async (name) => {
    const live = await record(recorders.originOf(name), name);
    // Timing may group the entries into parts differently. For the test's own queries the
    // payloads do not depend on it. In an app-shaped operation a fragment's payload holds the data
    // at its path so far, which includes the items its part streamed (see the next test), so
    // what Relay stores is compared instead.
    const operation = OPERATIONS[name];
    const view = (parts: ReadonlyArray<JsonValue>) =>
      operation === undefined ? sortedPayloads(parts) : storedBy(operation, parts);
    expect(view(live)).toEqual(view(fixtures()[name]));
  });

  it("give Relay the same store, not the same payloads, when the server groups the entries into fewer parts", () => {
    const parts = fixtures().failedDetail;
    // The page's readingTime fragment completes in one part, the sections come in the next.
    expect(parts[1]).toMatchObject({ completed: [{ id: "0" }] });
    expect(parts[2]).toMatchObject({
      incremental: [{ id: "1", items: [{ heading: "Node" }, { heading: "Defer" }] }],
    });
    const together = grouped(parts, 1);
    // Sent together, the fragment's payload (the data at ["fixturePage"] so far) holds them.
    expect(sortedPayloads(together)).not.toEqual(sortedPayloads(parts));
    const operation: readonly [ConcreteRequest, Variables] = [fixtureQuery, { slug: "relay" }];
    expect(storedBy(operation, together)).toEqual(storedBy(operation, parts));
  });

  it.each(NAMES)("are in the standard format: %s", (name) => {
    const [first, ...rest] = fixtures()[name];
    expect(first).toMatchObject({ pending: expect.any(Array), hasNext: true });
    for (const part of rest) {
      const incremental = isJsonObject(part) ? part["incremental"] : undefined;
      for (const entry of Array.isArray(incremental) ? incremental : []) {
        // Entries are named by id, never by path and label.
        expect(entry).toHaveProperty("id");
        expect(entry).not.toHaveProperty("path");
      }
    }
  });
});

describe("createConverter", () => {
  it("makes a deferred fragment one payload with its label and path, once it is completed", () => {
    const { payloads, doneAt } = convertAll(fixtures().deferred);
    expect(payloads).toEqual([
      { data: { fixturePage: { title: "Relay" } } },
      // The data at the fragment's path: what the initial payload had there, and the fragment's.
      { data: { title: "Relay", readingTime: "1 min read" }, label: "time", path: ["fixturePage"] },
    ]);
    expect(doneAt).toBe(fixtures().deferred.length - 1);
  });

  it("splits streamed items into one payload per item, each with its own path", () => {
    const { payloads } = convertAll(fixtures().streamed);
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

  it("converts @defer nested inside @stream: the detail's path goes through the item", () => {
    const { payloads } = convertAll(fixtures().nested);
    expect(payloads[0]).toEqual({ data: { fixturePage: { sections: [{ heading: "Install" }] } } });
    const details = payloads.filter((payload) => labelOf(payload) === "detail");
    expect(details).toEqual([
      {
        data: { heading: "Install", detail: "/fixture/getting-started#section-1" },
        label: "detail",
        path: ["fixturePage", "sections", 0],
      },
      {
        data: { heading: "Annotate", detail: "/fixture/getting-started#section-2" },
        label: "detail",
        path: ["fixturePage", "sections", 1],
      },
      {
        data: { heading: "Serve", detail: "/fixture/getting-started#section-3" },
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

  it("keeps a field error in a deferred fragment on that fragment's payload, rebased", () => {
    const missing = convertAll(fixtures().failing).payloads.find(
      (payload) => labelOf(payload) === "missing",
    );
    expect(missing).toMatchObject({ data: { node: null }, label: "missing", path: [] });
    expect(missing !== undefined && "errors" in missing ? missing.errors : []).toEqual([
      expect.objectContaining({ message: "No record has the id bm8tc3VjaDppZA", path: ["node"] }),
    ]);
    const time = convertAll(fixtures().deferredError).payloads[1];
    expect(time).toEqual({
      data: { title: "Relay", readingTime: null },
      errors: [
        {
          message: "Unexpected error.",
          path: ["readingTime"],
        },
      ],
      label: "time",
      path: ["fixturePage"],
    });
  });

  it("rebases an error in a streamed item onto that item's path", () => {
    const { payloads } = convertAll(fixtures().streamedError);
    expect(payloads[2]).toEqual({
      data: { heading: "Defer", text: null },
      errors: [{ message: "Unexpected error.", path: ["text"] }],
      label: "sections",
      path: ["fixturePage", "sections", 1],
    });
  });

  it("gives a fragment that failed as a whole (completed[].errors, no incremental) data, its errors as field errors", () => {
    const parts = readSiblings().failedFragment;
    // On the wire: a part with `completed` and no `incremental`.
    expect(parts[1]).toEqual({
      hasNext: true,
      completed: [
        {
          id: "0",
          errors: [
            {
              message: "Unexpected error.",
              path: ["fixturePage", "readingTime"],
            },
          ],
        },
      ],
    });
    const { payloads, failures } = convertAll(parts);
    expect(payloads[1]).toEqual({
      data: {
        id: toGlobalId("FixturePage", "relay"),
        title: "Relay",
        body: "Relay reads a Gratos schema, with @defer and @stream over gratos-server.",
        sections: [],
        readingTime: null,
      },
      errors: [
        {
          message: "Unexpected error.",
          path: ["readingTime"],
        },
      ],
      label: "fixtureQuery$defer$fixture_readingTime",
      path: ["fixturePage"],
    });
    expect(failures).toEqual([
      {
        label: "fixtureQuery$defer$fixture_readingTime",
        path: ["fixturePage"],
        errors: [expect.objectContaining({ path: ["fixturePage", "readingTime"] })],
      },
    ]);
  });

  it("emits a part's patches before its failures", () => {
    // Sent together, one part holds the streamed sections and the first one's failed fragment.
    const parts = grouped(readSiblings().failedDetail, 2);
    const index = parts.findIndex(
      (part) =>
        isJsonObject(part) && "incremental" in part && JSON.stringify(part).includes('"errors"'),
    );
    expect(parts[index]).toMatchObject({
      pending: [
        { path: ["fixturePage", "sections", 0], label: "fixtureQuery$defer$fixture_sectionDetail" },
        { path: ["fixturePage", "sections", 1], label: "fixtureQuery$defer$fixture_sectionDetail" },
      ],
      incremental: [{ items: [{ heading: "Node" }, { heading: "Defer" }] }],
      completed: [{ id: "1" }, { errors: [{ path: ["fixturePage", "sections", 0, "detail"] }] }],
    });
    const convert = createConverter();
    const before = parts.slice(0, index).map((part) => convert(part));
    expect(before.every((part) => part.failures.length === 0)).toBe(true);
    const { payloads, failures, done } = convert(parts[index] ?? null);
    expect(payloads.map(labelOf)).toEqual([
      "fixtureQuery$stream$sections",
      "fixtureQuery$stream$sections",
      "fixtureQuery$defer$fixture_sectionDetail",
    ]);
    expect(payloads[2]).toMatchObject({
      data: { heading: "Node", detail: null },
      errors: [{ message: "Unexpected error.", path: ["detail"] }],
      path: ["fixturePage", "sections", 0],
    });
    expect(failures).toHaveLength(1);
    expect(done).toBe(false);
  });

  it("puts a successful sibling first even when completed[] lists the failure first (graphql 17.1's own output)", async () => {
    const parts = await ownParts(
      "type Page { title: String nn: String! ok: String } type Query { page: Page }",
      {
        page: {
          title: "T",
          nn: () => {
            throw new Error("nn failed");
          },
          ok: "ok",
        },
      },
      '{ page { title ... @defer(label: "bad") { nn } ... @defer(label: "good") { ok } } }',
    );
    // Both fragments settle in one part, the failure listed first.
    expect(parts[1]).toMatchObject({
      incremental: [{ id: "1", data: { ok: "ok" } }],
      completed: [{ id: "0", errors: [{ message: "nn failed" }] }, { id: "1" }],
      hasNext: false,
    });
    const { payloads, failures } = convertAll(parts);
    expect(payloads).toEqual([
      { data: { page: { title: "T" } } },
      { data: { title: "T", ok: "ok" }, label: "good", path: ["page"] },
      {
        // The data at its path so far (the sibling's included), with the failed field null.
        data: { title: "T", ok: "ok", nn: null },
        errors: [{ message: "nn failed", locations: [{ line: 1, column: 43 }], path: ["nn"] }],
        label: "bad",
        path: ["page"],
      },
    ]);
    expect(failures.map((failure) => failure.label)).toEqual(["bad"]);
  });

  it("rebases a sibling's field error once in a failed fragment's payload, and nulls the field it names (graphql 17.1's own output)", async () => {
    // The fragments sit at ["page"]; the sibling's error is at ["page", "page", "status"], whose
    // path below the fragment starts with the fragment's own key again.
    const parts = await ownParts(
      "type Inner { status: String } type Page { title: String page: Inner nn: String! } type Query { page: Page }",
      {
        page: {
          title: "T",
          page: {
            status: () => {
              throw new Error("status failed");
            },
          },
          nn: () => {
            throw new Error("nn failed");
          },
        },
      },
      '{ page { title ... @defer(label: "good") { page { status } } ... @defer(label: "bad") { nn } } }',
    );
    const { payloads } = convertAll(parts);
    const bad = payloads.find((payload) => labelOf(payload) === "bad");
    expect(bad).toEqual({
      data: { title: "T", page: { status: null }, nn: null },
      errors: [
        { message: "nn failed", locations: [{ line: 1, column: 89 }], path: ["nn"] },
        {
          message: "status failed",
          locations: [{ line: 1, column: 51 }],
          path: ["page", "status"],
        },
      ],
      label: "bad",
      path: ["page"],
    });
    // The sibling's own payload has its error rebased once too.
    expect(payloads.find((payload) => labelOf(payload) === "good")).toMatchObject({
      errors: [{ message: "status failed", path: ["page", "status"] }],
    });
  });

  it("fills a fragment from a field selected both deferred and not, sent once, and from a subPath (graphql 17.1's own output)", async () => {
    const parts = await ownParts(
      "type Author { id: ID name: String } type Page { title: String author: Author } type Query { page: Page }",
      { page: { title: "T", author: { id: "a", name: "Ann" } } },
      '{ page { title author { id } ... @defer(label: "more") { title author { name } } } }',
    );
    // title is sent once, in the initial payload; author.name comes under a subPath.
    expect(parts[1]).toEqual({
      hasNext: false,
      incremental: [{ id: "0", data: { name: "Ann" }, subPath: ["author"] }],
      completed: [{ id: "0" }],
    });
    expect(convertAll(parts).payloads).toEqual([
      { data: { page: { title: "T", author: { id: "a" } } } },
      { data: { title: "T", author: { id: "a", name: "Ann" } }, label: "more", path: ["page"] },
    ]);
  });

  it("keeps a failed stream's items, and reports the failure only (graphql 17.1's own output)", async () => {
    const parts = await ownParts(
      "type Query { list: [Int] }",
      {
        async *list() {
          yield 1;
          throw new Error("source failed");
        },
      },
      '{ list @stream(initialCount: 0, label: "list") }',
    );
    expect(parts.at(-1)).toMatchObject({
      completed: [{ id: "0", errors: [{ message: "source failed", path: ["list"] }] }],
    });
    const { payloads, failures } = convertAll(parts);
    // Items are not objects: Relay streams objects, but the converter does not care.
    expect(payloads.map((payload) => ("path" in payload ? payload.path : undefined))).toEqual([
      undefined,
      ["list", 0],
    ]);
    expect(failures).toEqual([
      {
        label: "list",
        path: ["list"],
        errors: [expect.objectContaining({ message: "source failed" })],
      },
    ]);
  });

  it("turns hasNext: false into completion, and a part's own errors into a payload Relay ends on", () => {
    for (const parts of Object.values(fixtures())) {
      const convert = createConverter();
      const converted = parts.map((part) => convert(part));
      expect(converted.map((part) => part.done)).toEqual(
        converted.map((_, index) => index === parts.length - 1),
      );
    }
    const convert = createConverter();
    convert({ data: {}, pending: [{ id: "0", path: [] }], hasNext: true });
    // The server's last payload when a source failed or the response ended early.
    expect(convert({ errors: [{ message: "ended early" }], hasNext: false })).toEqual({
      payloads: [{ errors: [{ message: "ended early" }] }],
      failures: [],
      done: true,
    });
  });

  it("gives each error of a chunk to its item, and the others to the first item", () => {
    const convert = createConverter();
    convert({
      data: { list: [{}, {}, {}] },
      pending: [{ id: "0", path: ["list"], label: "s" }],
      hasNext: true,
    });
    const { payloads } = convert({
      incremental: [
        {
          id: "0",
          items: [{ a: null }, { b: null }, { c: 1 }],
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

  it("refuses an entry whose id is not pending", () => {
    const convert = createConverter();
    convert({ data: {}, pending: [], hasNext: true });
    expect(() => convert({ incremental: [{ id: "7", data: {} }], hasNext: false })).toThrow(
      "not pending",
    );
  });
});

describe("converterFor", () => {
  it("reads the standard format unless the Content-Type names Relay's, and a single result", () => {
    const convert = converterFor('multipart/mixed; boundary="-"; incrementalSpec=v0.2');
    convert({ data: { a: 1 }, pending: [{ id: "0", path: [] }], hasNext: true });
    expect(
      convert({
        incremental: [{ id: "0", data: { b: 2 } }],
        completed: [{ id: "0" }],
        hasNext: false,
      }).payloads,
    ).toEqual([{ data: { a: 1, b: 2 }, label: "", path: [] }]);
    const relay = converterFor('multipart/mixed; boundary="-"; incrementalSpec=relay');
    expect(relay([{ data: { a: 1 } }]).payloads).toEqual([{ data: { a: 1 } }]);
    // A single result is complete at once.
    expect(
      converterFor("application/graphql-response+json; charset=utf-8")({ data: { a: 1 } }),
    ).toEqual({ payloads: [{ data: { a: 1 } }], failures: [], done: true });
  });
});

describe("a real Relay environment, on the standard format", () => {
  it("keeps the field errors of a deferred fragment and of a streamed item", async () => {
    const source = await runPageQuery(recorders.originOf("deferredError"), ACCEPT_V02);
    const page = toGlobalId("FixturePage", "relay");
    expect(fieldErrorsOf(source, page)).toEqual({
      readingTime: [expect.objectContaining({ message: "Unexpected error." })],
    });
    expect(fieldErrorsOf(source, `client:${page}:sections:0`)).toBeUndefined();
    expect(fieldErrorsOf(source, `client:${page}:sections:1`)).toEqual({
      text: [expect.objectContaining({ message: "Unexpected error." })],
    });
  });

  it("stores no field error when nothing fails", async () => {
    const source = await runPageQuery(recorders.originOf("deferred"), ACCEPT_V02);
    const page = toGlobalId("FixturePage", "relay");
    expect(fieldErrorsOf(source, page)).toBeUndefined();
    expect(source.get(page)?.["readingTime"]).toBe("1 min read");
    expect(source.get(`client:${page}:sections:1`)?.["detail"]).toBe("/fixture/relay#section-2");
  });

  it("fed a recorded part with a failed fragment and a successful sibling: the sibling is stored, the component sees the failure, and the operation runs on to its end", () => {
    const parts = grouped(readSiblings().failedDetail, 2);
    const index = parts.findIndex(
      (part) =>
        isJsonObject(part) && "incremental" in part && JSON.stringify(part).includes('"errors"'),
    );
    expect(index).toBeGreaterThan(0);
    const fed = feedQuery();
    const convert = createConverter();
    const feed = (part: JsonValue | undefined) => {
      for (const payload of convert(part ?? null).payloads) {
        fed.next(payload);
      }
    };
    for (const part of parts.slice(0, index + 1)) {
      feed(part);
    }
    const page = toGlobalId("FixturePage", "relay");
    const first = `client:${page}:sections:0`;
    const source = fed.environment.getStore().getSource();
    // The sibling's data (the streamed section) is in the store.
    expect(source.get(first)?.["heading"]).toBe("Node");
    // The component reading the failed fragment (fixture_sectionDetail, its field under @catch) gets
    // the failure, not an empty value. (Relay hands a component a server error without its
    // message, which is for logs: here the masked error has nothing else.)
    expect(fed.read(fixture_sectionDetail, first)).toEqual({ detail: { ok: false, errors: [{}] } });
    expect(fieldErrorsOf(source, first)).toEqual({
      detail: [expect.objectContaining({ message: "Unexpected error." })],
    });
    // And the operation still runs: no error, no completion, still in flight.
    expect(fed.events.filter((event) => event !== "next")).toEqual([]);
    expect(fed.active()).toBe(true);
    for (const part of parts.slice(index + 1)) {
      feed(part);
    }
    fed.complete();
    expect(fed.events.filter((event) => event !== "next")).toEqual(["complete"]);
    expect(fed.read(fixture_sectionDetail, `client:${page}:sections:1`)).toEqual({
      detail: { ok: true, value: "/fixture/relay#section-2" },
    });
  });

  it("fed a recorded fragment that fails at a leaf of an object a sibling filled first: the sibling's field stays, and the failure is on the failing field", () => {
    // siblingsQuery (test/relay/siblings.ts) defers two fragments at the root that both read the
    // page: siblings_body arrives first, then siblings_readingTime fails at page.readingTime.
    const fed = feedQuery(siblingsQuery, {});
    const convert = createConverter();
    for (const part of readSiblings().failedSibling) {
      for (const payload of convert(part).payloads) {
        fed.next(payload);
      }
    }
    fed.complete();
    expect(fed.events.filter((event) => event !== "next")).toEqual(["complete"]);
    const page = toGlobalId("FixturePage", "relay");
    const source = fed.environment.getStore().getSource();
    // The failure kept the page linked: the sibling's field is still there.
    expect(source.get("client:root")?.['fixturePage(slug:"relay")']).toEqual({ __ref: page });
    expect(fed.read(siblings_body, "client:root")).toEqual({
      fixturePage: { body: expect.stringContaining("Relay") },
    });
    // And the failure is on the field that failed, which the component reads under @catch.
    expect(fieldErrorsOf(source, page)).toEqual({
      readingTime: [expect.objectContaining({ message: "Unexpected error." })],
    });
    expect(fed.read(siblings_readingTime, "client:root")).toEqual({
      fixturePage: { readingTime: { ok: false, errors: [{}] } },
    });
  });

  it("fed a recorded fragment that fails above an abstract object no part has sent: the failure nulls that object, and a later sibling is stored", () => {
    // abstractQuery (test/relay/abstract.ts) defers two fragments at the root: abstract_readingTime
    // fails at node.readingTime, and the null reaches the node (a Node, abstract), then the
    // fragment; abstract_body arrives in a later part.
    const fed = feedQuery(abstractQuery, {});
    const convert = createConverter();
    for (const part of readSiblings().failedAbstract) {
      for (const payload of convert(part).payloads) {
        fed.next(payload);
      }
    }
    fed.complete();
    expect(fed.events.filter((event) => event !== "next")).toEqual(["complete"]);
    const page = toGlobalId("FixturePage", "relay");
    const source = fed.environment.getStore().getSource();
    // The node no part has sent is null, not an object made without its __typename.
    expect(source.get("client:root")?.['node(id:"Rml4dHVyZVBhZ2U6cmVsYXk")']).toBeNull();
    // The component sees the failure on the node, with the path below it the error came by.
    expect(fed.read(abstract_readingTime, "client:root")).toEqual({
      node: { ok: false, errors: [{ path: ["readingTime"] }] },
    });
    // And the later sibling was stored.
    expect(source.get("client:root")?.['fixturePage(slug:"relay")']).toEqual({ __ref: page });
    expect(fed.read(abstract_body, "client:root")).toEqual({
      fixturePage: { body: expect.stringContaining("Relay") },
    });
  });

  it("fed a recorded stream with a null item between two objects: the later item is stored at its own index, the null's index holds no record, and the operation runs to its end", () => {
    // nullItemQuery (test/relay/nullItem.ts) streams three sections; the second is null, with
    // the field error that nulled it.
    const fed = feedQuery(nullItemQuery, {});
    const convert = createConverter();
    const failures = [];
    for (const part of fixtures().nullItem) {
      const converted = convert(part);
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

  it("would end the operation on the failure given as errors with no data (why the converter gives it data)", () => {
    const parts = grouped(readSiblings().failedDetail, 2);
    const fed = feedQuery();
    const convert = createConverter();
    for (const payload of convert(parts[0] ?? null).payloads) {
      fed.next(payload);
    }
    fed.next({ errors: [{ message: "Unexpected error." }] });
    expect(fed.events.at(-1)).toMatch(/^error: No data returned for operation `fixtureQuery`/);
    expect(fed.active()).toBe(false);
  });

  it("keeps running past a deferred fragment that failed, which ends the one beside it, over the app's fetch function", async () => {
    const source = await runPageQuery(recorders.originOf("failedDetail"), ACCEPT_V02);
    const page = toGlobalId("FixturePage", "relay");
    expect(fieldErrorsOf(source, `client:${page}:sections:0`)).toEqual({
      detail: [expect.objectContaining({ message: "Unexpected error." })],
    });
    // The server ends the other row's fragment too, with neither its data nor an error.
    expect(source.get(`client:${page}:sections:1`)?.["heading"]).toBe("Defer");
    expect(source.get(`client:${page}:sections:1`)).not.toHaveProperty("detail");
  });
});
