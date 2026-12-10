// Relay's own payloads (docs/plan.html R1, `multipart/mixed; incrementalSpec=relay`), which
// gratos-server converts for Relay itself, against the app's converter of graphql 17's format
// (app/relay/convertV02.ts): for every query the converter tests record, the server's payloads
// are what the converter makes of graphql 17's parts for the same query, and so are the failures
// they list. Then a real Relay environment fed the server's parts, each as one batch, stores what
// the converter's payloads store, with deferDeduplicatedFields on and off: these tests pin what
// Relay reads (a relay-runtime that reads otherwise fails them).
import { getRequest } from "relay-runtime";
import type { ConcreteRequest, GraphQLSingularResponse, Variables } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isJsonList, isJsonObject, parseJson } from "../app/relay/convert.ts";
import type { Failure, JsonValue } from "../app/relay/convert.ts";
import { createConverter } from "../app/relay/convertV02.ts";
import {
  ACCEPT,
  ACCEPT_V02,
  fromRelayPayloads,
  readResponse,
  requestBody,
} from "../app/relay/fetchGraphQL.ts";
import { readParts } from "../app/relay/multipart.ts";
import { PAGE_SIZE } from "../app/components/changelogEntries.tsx";
import changelogQuery from "../src/generated/relay/changelogQuery.graphql.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";
import abstractQuery from "../src/generated/relay-test/abstractQuery.graphql.ts";
import fixtureQuery from "../src/generated/relay-test/fixtureQuery.graphql.ts";
import inParentQuery from "../src/generated/relay-test/inParentQuery.graphql.ts";
import inParent_title from "../src/generated/relay-test/inParent_title.graphql.ts";
import nullItemQuery from "../src/generated/relay-test/nullItemQuery.graphql.ts";
import replayedQuery from "../src/generated/relay-test/replayedQuery.graphql.ts";
import siblingsQuery from "../src/generated/relay-test/siblingsQuery.graphql.ts";
import { toGlobalId } from "../src/schema/Node.ts";
import { failingSchema } from "./support/failing.ts";
import { fixtureDocuments, fixtureSchema } from "./support/fixtures.ts";
import { NAMES, record, recordRelay, startRecorders } from "./support/record.ts";
import type { QueryName, Recorders } from "./support/record.ts";
import { feedQuery, fieldErrorsOf } from "./support/relay.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let recorders: Recorders;
/** A /graphql that serves this file's own queries (test/relay/relayFormat.ts), by id. */
let failing: Served;
let docs: Served;

const OWN = {
  "test:replayed": getRequest(replayedQuery).params.text ?? "",
  "test:inParent": getRequest(inParentQuery).params.text ?? "",
  // A @defer inside a @defer, under a field that fails at once (on the failing schema).
  "test:nested": `query NestedDefer {
    fixturePage(slug: "relay") {
      readingTime
      ... @defer(label: "outer") {
        title
        ... @defer(label: "inner") { readingTime body }
      }
    }
  }`,
};

beforeAll(async () => {
  recorders = await startRecorders();
  failing = await serve({
    schema: failingSchema(),
    documents: { ...fixtureDocuments(fixtureQuery), ...OWN },
  });
  docs = await serve({ schema: fixtureSchema(), documents: { ...fixtureDocuments(), ...OWN } });
});

afterAll(async () => {
  await recorders.close();
  await failing.close();
  await docs.close();
});

/** `value` with every object's keys sorted. */
const sortedKeys = (value: JsonValue): JsonValue => {
  if (isJsonList(value)) {
    return value.map(sortedKeys);
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([key, member]): [string, JsonValue] => [key, sortedKeys(member)]),
    );
  }
  return value;
};

/** `value` as JSON text with every object's keys sorted, so member order does not count. */
const canonical = (value: unknown): string =>
  JSON.stringify(sortedKeys(parseJson(JSON.stringify(value))));

/** What graphql 17's parts become through the app's converter: every payload, every failure. */
const converted = (parts: ReadonlyArray<JsonValue>) => {
  const convert = createConverter();
  const results = parts.map((part) => convert(part));
  return {
    payloads: results.flatMap((result) => result.payloads),
    failures: results.flatMap((result) => result.failures),
  };
};

/** A payload Relay skips: data null, extensions, no errors (the server's failures and end). */
const isSkipped = (payload: JsonValue): boolean =>
  isJsonObject(payload) && payload["data"] === null && !("errors" in payload);

/** A Relay payload without the members Relay ignores (`hasNext`, `failures`). */
const withoutMarks = (payload: JsonValue): JsonValue => {
  if (!isJsonObject(payload)) {
    return payload;
  }
  const { hasNext: _hasNext, failures: _failures, ...rest } = payload;
  return rest;
};

/** The failures the server's parts list, on their skipped payloads. */
const listedFailures = (parts: ReadonlyArray<JsonValue>): Array<Failure> =>
  parts.flatMap((part) => fromRelayPayloads(part).failures);

/** Sorted, as timing may group a response's parts differently in two runs. */
const sorted = (values: ReadonlyArray<unknown>) => values.map(canonical).toSorted();

/** The parts of the response to `body` from `origin`, asked for with `accept`. */
const partsFrom = async (origin: string, body: string, accept: string) => {
  const response = await fetch(`${origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept },
    body,
  });
  const parts: Array<JsonValue> = [];
  for await (const text of readParts(response)) {
    parts.push(parseJson(text));
  }
  return parts;
};

/** Checks Relay's payloads against what the app's converter makes of graphql 17's parts. */
const compare = (v02: ReadonlyArray<JsonValue>, relay: ReadonlyArray<JsonValue>) => {
  // Every part is an array of payloads; only the last payload says the response ended.
  expect(relay.every((part) => isJsonList(part))).toBe(true);
  const flat = relay.flatMap((part) => (isJsonList(part) ? [...part] : []));
  const ended = flat.map((payload) => isJsonObject(payload) && payload["hasNext"] === false);
  expect(ended.indexOf(true)).toBe(flat.length - 1);
  const expected = converted(v02);
  const data = flat.flatMap((payload) => (isSkipped(payload) ? [] : [withoutMarks(payload)]));
  expect(sorted(data)).toEqual(sorted(expected.payloads));
  expect(sorted(listedFailures(relay))).toEqual(sorted(expected.failures));
};

describe("the server's Relay payloads, against the app's converter of graphql 17's format", () => {
  it.each(NAMES)("%s", async (name: QueryName) => {
    const origin = recorders.originOf(name);
    compare(await record(origin, name, "incrementalSpec=v0.2"), await recordRelay(origin, name));
  });

  it("a @defer inside a @defer, under a field that fails at once", async () => {
    const body = JSON.stringify({ documentId: "test:nested" });
    const v02 = await partsFrom(failing.origin, body, ACCEPT_V02);
    const relay = await partsFrom(failing.origin, body, ACCEPT);
    compare(v02, relay);
    // The inner fragment resends readingTime's null, with its error.
    const inner = relay
      .flatMap((part) => (isJsonList(part) ? [...part] : []))
      .find((payload) => isJsonObject(payload) && payload["label"] === "inner");
    expect(inner).toMatchObject({
      errors: [expect.objectContaining({ path: ["readingTime"] })],
    });
  });
});

/** What Relay stores once fed `payloads` one at a time (the converter's path). */
const storedByConverter = (
  [query, variables]: readonly [ConcreteRequest, Variables],
  parts: ReadonlyArray<JsonValue>,
) => {
  const fed = feedQuery(query, variables);
  for (const payload of converted(parts).payloads) {
    fed.next(payload);
  }
  fed.complete();
  const store = fed.environment.getStore().getSource();
  return { fed, store, source: store.toJSON(), events: fed.events };
};

/** A part of Relay's payloads, as Relay's network layer takes it (one batch). */
const isBatch = (value: unknown): value is ReadonlyArray<GraphQLSingularResponse> =>
  Array.isArray(value) &&
  value.every((payload: unknown) => typeof payload === "object" && payload !== null);

/** What Relay stores once fed the server's parts, each as one batch. */
const storedByRelay = (
  [query, variables]: readonly [ConcreteRequest, Variables],
  parts: ReadonlyArray<JsonValue>,
  deferDeduplicatedFields: boolean,
) => {
  const fed = feedQuery(query, variables, deferDeduplicatedFields);
  for (const part of parts) {
    // The part as the server sent it, `hasNext` and `failures` included: Relay ignores them.
    if (!isBatch(part)) {
      throw new TypeError("A part of Relay's payloads is not a list of objects.");
    }
    fed.next(part);
  }
  fed.complete();
  const store = fed.environment.getStore().getSource();
  return { fed, store, source: store.toJSON(), events: fed.events };
};

/** The Relay operations of the recorded names that Relay compiled. */
const OPERATIONS: ReadonlyArray<readonly [QueryName, readonly [ConcreteRequest, Variables]]> = [
  ["failedFragment", [fixtureQuery, { slug: "relay" }]],
  ["failedDetail", [fixtureQuery, { slug: "relay" }]],
  ["failedSibling", [siblingsQuery, {}]],
  ["failedAbstract", [abstractQuery, {}]],
  ["nullItem", [nullItemQuery, {}]],
];

describe("a real Relay environment, fed the server's Relay payloads", () => {
  it.each(OPERATIONS)("stores what the converter's payloads store: %s", async (name, operation) => {
    const origin = recorders.originOf(name);
    const v02 = await record(origin, name, "incrementalSpec=v0.2");
    const relay = await recordRelay(origin, name);
    const expected = storedByConverter(operation, v02);
    for (const deduplicated of [true, false]) {
      const stored = storedByRelay(operation, relay, deduplicated);
      expect(stored.source).toEqual(expected.source);
      expect(stored.events.filter((event) => event.startsWith("error"))).toEqual([]);
      expect(stored.events.at(-1)).toBe("complete");
    }
  });

  it.each([
    ["the docs page's deferred related pages", pageQuery, { slug: "relay" }],
    [
      "the changelog's @stream_connection (a labelled @stream on its edges, a labelled @defer for its page info)",
      changelogQuery,
      { first: PAGE_SIZE },
    ],
  ] as const)("stores what the converter's payloads store: %s", async (_name, query, variables) => {
    // The app's own queries: relay-compiler persisted them, and the server trusts their ids.
    const body = requestBody(getRequest(query).params, variables);
    const v02 = await partsFrom(docs.origin, body, ACCEPT_V02);
    const relay = await partsFrom(docs.origin, body, ACCEPT);
    const operation = [query, variables] as const;
    const expected = storedByConverter(operation, v02);
    for (const deduplicated of [true, false]) {
      const stored = storedByRelay(operation, relay, deduplicated);
      expect(stored.source).toEqual(expected.source);
      expect(stored.events.at(-1)).toBe("complete");
    }
  });

  it("keeps the error of a field that fails at once and is replayed by a deferred fragment", async () => {
    const relay = await partsFrom(
      failing.origin,
      JSON.stringify({ documentId: "test:replayed" }),
      ACCEPT,
    );
    const page = toGlobalId("FixturePage", "relay");
    for (const deduplicated of [true, false]) {
      const { store } = storedByRelay([replayedQuery, {}], relay, deduplicated);
      expect(fieldErrorsOf(store, page)).toEqual({
        readingTime: [expect.objectContaining({ message: "Unexpected error." })],
      });
    }
    // The converter of graphql 17's format keeps it too (its replayed-error fix).
    const v02 = await partsFrom(
      failing.origin,
      JSON.stringify({ documentId: "test:replayed" }),
      ACCEPT_V02,
    );
    const { store } = storedByConverter([replayedQuery, {}], v02);
    expect(fieldErrorsOf(store, page)).toEqual({
      readingTime: [expect.objectContaining({ message: "Unexpected error." })],
    });
  });

  it("completes a @defer whose fields its parent already selects, which graphql 17 never announces", async () => {
    // Nothing is deferred, so the server answers one result, as JSON: the fetch function reads it.
    const response = await fetch(`${docs.origin}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: ACCEPT },
      body: JSON.stringify({ documentId: "test:inParent" }),
    });
    const fed = feedQuery(inParentQuery, {});
    await readResponse(response, (payload) => {
      fed.next(payload);
    });
    fed.complete();
    expect(fed.events.at(-1)).toBe("complete");
    expect(fed.active()).toBe(false);
    expect(fed.read(inParent_title, toGlobalId("FixturePage", "relay"))).toEqual({
      title: "Relay",
    });
  });

  it("ends the operation with the server's message on its own last errors payload", () => {
    const fed = feedQuery();
    fed.next(fromRelayPayloads([{ data: { fixturePage: null } }]).payloads);
    fed.next(
      fromRelayPayloads([{ errors: [{ message: "the source failed" }], hasNext: false }]).payloads,
    );
    expect(fed.events.at(-1)).toMatch(/^error: .*the source failed/s);
  });
});

describe("the app's fetch function over Relay's payloads", () => {
  it("reads a served response to its end, payload by payload", async () => {
    const response = await fetch(`${docs.origin}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: ACCEPT },
      body: requestBody(getRequest(pageQuery).params, { slug: "relay" }),
    });
    expect(response.headers.get("content-type")).toContain("incrementalSpec=relay");
    const payloads: Array<GraphQLSingularResponse> = [];
    await readResponse(response, (payload) => {
      payloads.push(payload);
    });
    expect(payloads.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects a body cut before hasNext: false", async () => {
    const text =
      '\r\n---\r\ncontent-type: application/json\r\n\r\n[{"data":{"fixturePage":null}}]\r\n-----\r\n';
    const response = new Response(text, {
      headers: { "content-type": 'multipart/mixed; boundary="-"; incrementalSpec=relay' },
    });
    await expect(readResponse(response, () => undefined)).rejects.toThrow(
      /ended before its last part/,
    );
  });
});
