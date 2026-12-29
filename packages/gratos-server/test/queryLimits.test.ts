// What bounds a server that takes any query (docs/plan.html, "Limits for a server that takes any query"):
// maxQueryLength, for a query sent as text and for the names its fields have in the answer, with
// its fragments written out; incremental({ maxDeferred }); and the memory the document cache and
// apq()'s store keep.
import { describe, expect, it } from "vitest";

import { DocumentCache } from "../src/core/documents.ts";
import { Lru } from "../src/core/lru.ts";
import { parseCountedDocument } from "../src/engine/documents.ts";
import {
  apq,
  createServer,
  deferredCount,
  incremental,
  sha256Hex,
  trustedDocuments,
} from "../src/index.ts";
import { Kind, parse } from "../src/engine/graphql.ts";
import { gql, post, send } from "./support/http.ts";
import { basicSchema } from "./support/schema.ts";

const LIMIT = 64 * 1024;

/** `{ count }`, padded with spaces to `length` characters. */
const padded = (length: number) => "{ count }".padEnd(length);

/** A fragment with one alias of `length` characters, spread under `count` fields. */
const spread = (length: number, count: number) =>
  `{ ${Array.from({ length: count }, (_, at) => `a${at}: __type(name: "Int") { ...F }`).join(" ")} } fragment F on __Type { ${"N".repeat(length)}: name }`;

describe("maxQueryLength", () => {
  it.each(["application/json", "application/graphql-response+json"])(
    "is 64 Ki characters by default: a longer query is refused before it is parsed (%s)",
    async (accept) => {
      const phases: Array<string> = [];
      const server = createServer({
        schema: basicSchema(),
        plugins: [{ onPhase: ({ name }) => void phases.push(name) }],
      });
      expect((await gql(server, padded(LIMIT))).status).toBe(200);
      phases.length = 0;
      const sent = await gql(server, padded(LIMIT + 1), { accept });
      expect(sent.status).toBe(400);
      expect(sent.error).toEqual({
        message: `The query is ${LIMIT + 1} characters long; the limit is ${LIMIT}.`,
        extensions: { code: "QUERY_TOO_LONG" },
      });
      expect(phases).toEqual([]);
    },
  );

  it.each(["application/json", "application/graphql-response+json"])(
    "counts the names a fragment gives the answer each time it is spread (%s)",
    async (accept) => {
      const server = createServer({ schema: basicSchema() });
      expect((await gql(server, spread(1000, 50))).status).toBe(200);
      const sent = await gql(server, spread(1000, 70), { accept });
      expect(sent.status).toBe(400);
      expect(sent.error?.extensions).toEqual({ code: "QUERY_TOO_LONG" });
      expect(sent.error?.message).toMatch(/^The names of the query's fields, .* are 70\d{3} char/);
    },
  );

  it("can be raised, turned off, and is checked at startup", async () => {
    const off = createServer({ schema: basicSchema(), maxQueryLength: Infinity });
    expect((await gql(off, padded(LIMIT + 1))).status).toBe(200);
    expect((await gql(off, spread(1000, 70))).status).toBe(200);
    const small = createServer({ schema: basicSchema(), maxQueryLength: 9 });
    expect((await gql(small, "{ count }")).status).toBe(200);
    expect((await gql(small, "{ count  }")).status).toBe(400);
    for (const maxQueryLength of [0, -1, 1.5, Number.NaN]) {
      expect(() => createServer({ schema: basicSchema(), maxQueryLength })).toThrow(
        /maxQueryLength must be a positive safe integer or Infinity/,
      );
    }
  });

  it("does not check a trusted document", async () => {
    const documents = { long: padded(LIMIT + 1), spread: spread(1000, 70) };
    const server = createServer({
      schema: basicSchema(),
      plugins: [trustedDocuments({ documents })],
    });
    for (const documentId of Object.keys(documents)) {
      expect((await send(server, post({ documentId }))).status, documentId).toBe(200);
    }
  });
});

describe("incremental({ maxDeferred })", () => {
  const deferred = "... @defer { hello }";
  const accept = "multipart/mixed";

  it("refuses an operation that uses more @defer and @stream, fragments included", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [incremental({ maxDeferred: 2 })],
    });
    const within = await server.handle(post({ query: `{ ${deferred} ${deferred} }` }, { accept }));
    expect(within.status).toBe(200);
    await within.text();
    for (const query of [
      `{ ${deferred} ${deferred} ${deferred} }`,
      `{ ...F ...F } fragment F on Query { ${deferred} ${deferred} }`,
      `query A { ${deferred} ...F } fragment F on Query { ... { ...G } } fragment G on Query { ${deferred} ${deferred} }`,
    ]) {
      const sent = await gql(server, query);
      expect(sent.status, query).toBe(400);
      expect(sent.error?.extensions?.["code"]).toBe("TOO_MANY_DEFERRED");
      expect(sent.error?.message).toMatch(
        /^The operation uses @defer and @stream [34] times; the limit is 2\.$/,
      );
    }
    // Only the operation that runs counts.
    const two = `query A { hello } query B { ${deferred} ${deferred} ${deferred} }`;
    expect((await gql(server, two, { operationName: "A" })).status).toBe(200);
    expect((await gql(server, two, { operationName: "B" })).status).toBe(400);
  });

  it("has no limit by default, and refuses one that is not a whole number", async () => {
    const server = createServer({ schema: basicSchema(), plugins: [incremental()] });
    const response = await server.handle(post({ query: `{ ${deferred.repeat(50)} }` }, { accept }));
    expect(response.status).toBe(200);
    await response.text();
    for (const maxDeferred of [-1, 1.5, Number.NaN]) {
      expect(() => incremental({ maxDeferred })).toThrow(/maxDeferred must be a whole number/);
    }
  });

  it("deferredCount counts @stream too", () => {
    const document = parse(
      `{ list @stream { id } ...F ...F @defer } fragment F on Query { ${deferred} }`,
    );
    const [operation] = document.definitions;
    expect(
      operation?.kind === Kind.Operation && deferredCount(document, operation.selectionSet),
    ).toBe(4);
  });
});

/** How many copies of `query` a cache for 100 documents keeps. */
const fill = (query: string) => {
  const cache = new DocumentCache(100);
  const parsed = parseCountedDocument(query, 10_000);
  for (let at = 0; at < 200; at += 1) {
    cache.set(0, `${query}#${at}`, parsed);
  }
  return cache.size;
};

const extensionsOf = async (query: string) => ({
  persistedQuery: { version: 1, sha256Hash: await sha256Hex(query) },
});

const long = (at: number) => `{ a${at}: count }`.padEnd(60_000);

describe("what the caches keep", () => {
  it("an Lru keeps a weight, and always its last entry", () => {
    const lru = new Lru<string, string>(10, { max: 10, of: (value) => value.length });
    lru.set("a", "aaaa");
    lru.set("b", "bbbb");
    expect(lru.get("a")).toBe("aaaa"); // b is now the oldest
    lru.set("c", "cccc");
    expect([lru.get("a"), lru.get("b"), lru.get("c")]).toEqual(["aaaa", undefined, "cccc"]);
    lru.set("a", "a"); // Replacing an entry gives its weight back.
    lru.set("d", "dddd");
    expect(lru.size).toBe(3);
    lru.set("big", "x".repeat(100));
    expect(lru.size).toBe(1);
    lru.clear();
    lru.set("a", "aaaa");
    lru.set("b", "bbbb");
    expect(lru.size).toBe(2);
  });

  it("the document cache keeps fewer documents when they are very large", () => {
    expect(fill("{ a b c d e }".padEnd(5000))).toBe(100);
    // About 1 MB each: 9,980 tokens.
    expect(fill(`{ ${"a ".repeat(9978)}}`)).toBeLessThan(8);
  });

  it("apq()'s store forgets the oldest queries when they are very long, and the client sends one again", async () => {
    const server = createServer({ schema: basicSchema(), plugins: [apq({ max: 8 })] });
    for (const at of [1, 2, 3]) {
      const query = long(at);
      const sent = await send(server, post({ query, extensions: await extensionsOf(query) }));
      expect(sent.status).toBe(200);
    }
    expect((await send(server, post({ extensions: await extensionsOf(long(3)) }))).status).toBe(
      200,
    );
    const forgotten = await send(server, post({ extensions: await extensionsOf(long(1)) }));
    expect(forgotten.error?.extensions).toEqual({ code: "PERSISTED_QUERY_NOT_FOUND" });
  });
});
