// The converter (app/relay/convert.ts) on payloads recorded from the server
// (test/fixtures/payloads.json, written by test/support/record.ts): a deferred fragment,
// streamed items, @defer nested inside @stream, an error in a deferred fragment, and completion.
// The first test checks that the recordings are still what the server sends.
import { readFileSync, writeFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isJsonObject, parseJson, toRelayPayloads } from "../app/relay/convert.ts";
import type { JsonValue } from "../app/relay/convert.ts";
import type { GraphQLSingularResponse } from "relay-runtime";
import { NAMES, QUERIES, record } from "./support/record.ts";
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

beforeAll(async () => {
  served = await serve();
  if (recording) {
    const fixtures: Record<string, Array<JsonValue>> = {};
    for (const name of NAMES) {
      fixtures[name] = await record(served.origin, QUERIES[name]);
    }
    writeFileSync(fixturesFile, `${JSON.stringify(fixtures, null, 2)}\n`);
  }
});

afterAll(async () => {
  await served.close();
});

describe("the recorded payloads", () => {
  it.each(NAMES)("are what the server sends now: %s", async (name) => {
    const live = await record(served.origin, QUERIES[name]);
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
