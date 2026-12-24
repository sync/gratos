// trustedDocuments() (docs/plan.html D1): a known documentId is served over every transport, an
// unknown one and a text query are refused before anything executes, and every entry is
// validated in onReady against the schema the server serves, at startup and on replaceSchema.
import { describe, expect, it, vi } from "vitest";

import { createServer, incremental, trustedDocuments } from "../src/index.ts";
import type { Plugin } from "../src/index.ts";
import { gql, post, send } from "./support/http.ts";
import { fieldOf, makeSchema } from "./support/schema.ts";
import { readMultipart, readSse } from "./support/stream.ts";

const MULTIPART = 'multipart/mixed; boundary="-"; incrementalSpec=v0.2';

/** A schema with a query, a slow field to defer, and a subscription, counting resolver calls. */
const schemaOf = (sdlExtra = "") => {
  const calls = { hello: 0, ticks: 0 };
  const schema = makeSchema(
    `
      type Query { hello: String slow: String ${sdlExtra} }
      type Subscription { ticks: Int }
    `,
    {
      Query: {
        hello: () => {
          calls.hello += 1;
          return "hello";
        },
        slow: () => "slow",
      },
      Subscription: {
        ticks: (payload: number) => payload,
      },
    },
  );
  const ticks = fieldOf(schema, "Subscription.ticks");
  if (ticks !== undefined) {
    ticks.subscribe = async function* () {
      calls.ticks += 1;
      yield 1;
      yield 2;
    };
  }
  return { schema, calls };
};

const DOCUMENTS = {
  hello: "query Hello { hello }",
  deferred: 'query Deferred { hello ... @defer(label: "later") { slow } }',
  ticks: "subscription Ticks { ticks }",
};

describe("trustedDocuments(): a known documentId", () => {
  it.each([
    { order: "incremental() before it", first: true },
    { order: "incremental() after it", first: false },
  ])("is served over JSON, multipart/mixed (@defer) and SSE ($order)", async ({ first }) => {
    const { schema } = schemaOf();
    const trusted = trustedDocuments({ documents: DOCUMENTS });
    const server = createServer({
      schema,
      plugins: first ? [incremental(), trusted] : [trusted, incremental()],
    });
    expect((await send(server, post({ documentId: "hello" }))).body).toEqual({
      data: { hello: "hello" },
    });

    const deferred = await server.handle(
      post({ documentId: "deferred", operationName: "Deferred" }, { accept: MULTIPART }),
    );
    expect(deferred.headers.get("content-type")).toBe(MULTIPART);
    expect(readMultipart(await deferred.text())).toEqual([
      {
        data: { hello: "hello" },
        pending: [{ id: "0", path: [], label: "later" }],
        hasNext: true,
      },
      {
        incremental: [{ id: "0", data: { slow: "slow" } }],
        completed: [{ id: "0" }],
        hasNext: false,
      },
    ]);

    const ticks = await server.handle(
      post({ documentId: "ticks" }, { accept: "text/event-stream" }),
    );
    const sse = readSse(await ticks.text());
    expect(sse.names).toEqual(["next", "next", "complete"]);
    expect(sse.payloads).toEqual([{ data: { ticks: 1 } }, { data: { ticks: 2 } }]);
  });

  it("treats an id that names an Object.prototype member as only an id", async () => {
    const { schema } = schemaOf();
    // JSON.parse makes "__proto__" an own key, as reading relay-compiler's map does.
    const documents: Record<string, string> = JSON.parse('{"__proto__": "{ hello }"}');
    const server = createServer({
      schema,
      plugins: [trustedDocuments({ documents })],
    });
    expect((await send(server, post({ documentId: "__proto__" }))).body).toEqual({
      data: { hello: "hello" },
    });
    const record = createServer({
      schema,
      plugins: [trustedDocuments({ documents: { hello: "{ hello }" } })],
    });
    expect((await send(record, post({ documentId: "constructor" }))).error?.extensions).toEqual({
      code: "PERSISTED_DOCUMENT_NOT_FOUND",
    });
  });
});

/** A server with the plugin, and an onExecute spy that would see any operation. */
const refusing = () => {
  const { schema, calls } = schemaOf();
  const onExecute = vi.fn(() => undefined);
  const server = createServer({
    schema,
    plugins: [incremental(), trustedDocuments({ documents: DOCUMENTS }), { onExecute }],
  });
  return { server, calls, onExecute };
};

describe("trustedDocuments(): refusals", () => {
  it("refuses an unknown documentId with PERSISTED_DOCUMENT_NOT_FOUND, before anything executes", async () => {
    const { server, calls, onExecute } = refusing();
    const sent = await send(server, post({ documentId: "missing" }));
    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({
      errors: [
        {
          message: "No persisted document has this documentId.",
          extensions: { code: "PERSISTED_DOCUMENT_NOT_FOUND" },
        },
      ],
    });
    expect(onExecute).not.toHaveBeenCalled();
    expect(calls.hello).toBe(0);
  });

  it("refuses a query sent as text with PERSISTED_DOCUMENT_REQUIRED, even one in the map", async () => {
    const { server, calls, onExecute } = refusing();
    for (const query of ["{ hello }", DOCUMENTS.hello]) {
      const sent = await gql(server, query);
      expect(sent.status).toBe(400);
      expect(sent.error?.extensions).toEqual({ code: "PERSISTED_DOCUMENT_REQUIRED" });
    }
    // A subscription sent as text never starts its source either.
    const sse = await server.handle(
      post({ query: DOCUMENTS.ticks }, { accept: "text/event-stream" }),
    );
    expect(readSse(await sse.text()).payloads[0]?.errors?.[0]?.extensions).toEqual({
      code: "PERSISTED_DOCUMENT_REQUIRED",
    });
    expect(onExecute).not.toHaveBeenCalled();
    expect(calls).toEqual({ hello: 0, ticks: 0 });
  });

  it("refuses a request with neither a documentId nor a query with PERSISTED_DOCUMENT_REQUIRED", async () => {
    const { server } = refusing();
    const sent = await send(server, post({ variables: {} }));
    expect(sent.status).toBe(400);
    expect(sent.error?.extensions).toEqual({ code: "PERSISTED_DOCUMENT_REQUIRED" });
  });

  it.each([
    ["documentId with query", { documentId: "hello", query: "{ hello }" }],
    ["a documentId that is not a string", { documentId: 1 }],
    ["a documentId that is an object", { documentId: { id: "hello" } }],
  ])("answers %s with a 400, before the plugin", async (_name, body) => {
    const { server, calls, onExecute } = refusing();
    const sent = await send(server, post(body));
    expect(sent.status).toBe(400);
    expect(sent.error?.extensions).toBeUndefined();
    expect(onExecute).not.toHaveBeenCalled();
    expect(calls.hello).toBe(0);
  });

  it("refuses a document a later onParams hook put in place of the trusted one", async () => {
    const { schema, calls } = schemaOf();
    const replacing: Plugin = { onParams: (params) => ({ ...params, query: "{ slow }" }) };
    const server = createServer({
      schema,
      plugins: [incremental(), trustedDocuments({ documents: DOCUMENTS }), replacing],
    });
    const sent = await send(server, post({ documentId: "hello" }));
    expect(sent.status).toBe(400);
    expect(sent.error?.extensions).toEqual({ code: "PERSISTED_DOCUMENT_REQUIRED" });
    expect(calls.hello).toBe(0);
  });

  it("refuses a map whose entries are not all strings", () => {
    const documents = { hello: "{ hello }", broken: 1 };
    expect(() =>
      // @ts-expect-error -- a JavaScript caller's map, as JSON.parse may return it.
      trustedDocuments({ documents }),
    ).toThrow(TypeError);
  });
});

describe("trustedDocuments(): every entry is validated in onReady", () => {
  const stale = { ...DOCUMENTS, gone: "query Gone { removed }" };

  it("an entry that fails validation makes a synchronous createServer throw", () => {
    const { schema } = schemaOf();
    expect(() =>
      createServer({ schema, plugins: [incremental(), trustedDocuments({ documents: stale })] }),
    ).toThrow(
      /1 persisted document\(s\) do not validate[^]*gone: Field removed is not defined on Query/,
    );
    // A syntax error is a failed entry too.
    expect(() =>
      createServer({ schema, plugins: [trustedDocuments({ documents: { bad: "{" } })] }),
    ).toThrow(/bad: Syntax Error/);
  });

  it("a @defer entry is validated with incremental()'s directives, wherever it is listed", () => {
    const { schema } = schemaOf();
    // Without incremental(), the schema has no @defer: the entry fails.
    expect(() =>
      createServer({ schema, plugins: [trustedDocuments({ documents: DOCUMENTS })] }),
    ).toThrow(/deferred: Unknown directive @defer/);
    // With it, listed after the plugin, onReady still sees the final schema.
    expect(() =>
      createServer({
        schema,
        plugins: [trustedDocuments({ documents: DOCUMENTS }), incremental()],
      }),
    ).not.toThrow();
  });

  it("validates with the server's rules: @defer on a mutation is refused", () => {
    const withMutation = makeSchema("type Query { hello: String } type Mutation { bump: Int }");
    expect(() =>
      createServer({
        schema: withMutation,
        plugins: [
          incremental(),
          trustedDocuments({ documents: { bump: "mutation { ... @defer { bump } }" } }),
        ],
      }),
    ).toThrow(/bump: .*@defer/);
  });

  it("an entry that fails validation fails an async startup: every request gets a 500", async () => {
    const { schema, calls } = schemaOf();
    const errors: Array<unknown> = [];
    const server = createServer({
      schema,
      logger: { warn: () => {}, error: (message: string) => errors.push(message) },
      plugins: [
        incremental(),
        { onServer: () => Promise.resolve() },
        trustedDocuments({ documents: stale }),
      ],
    });
    for (const body of [{ documentId: "hello" }, { documentId: "gone" }, { query: "{ hello }" }]) {
      const sent = await send(server, post(body));
      expect(sent.status).toBe(500);
      expect(sent.error?.message).toBe("Unexpected error.");
    }
    expect(calls.hello).toBe(0);
    expect(errors).toEqual(["gratos-server: the startup failed."]);
  });

  it("a replaceSchema an entry fails against rethrows, and the previous schema keeps serving every id", async () => {
    const { schema } = schemaOf();
    const server = createServer({
      schema,
      plugins: [incremental(), trustedDocuments({ documents: DOCUMENTS })],
    });
    const current = server.control.schema();
    // A schema without Query.slow (nor @defer): the deferred entry no longer validates.
    const narrowed = makeSchema("type Query { hello: String } type Subscription { ticks: Int }");
    expect(() => {
      server.control.replaceSchema(narrowed);
    }).toThrow(/deferred: /);
    expect(server.control.schema()).toBe(current);
    expect(server.control.generation()).toBe(1);
    expect((await send(server, post({ documentId: "hello" }))).body).toEqual({
      data: { hello: "hello" },
    });
    const deferred = await server.handle(post({ documentId: "deferred" }, { accept: MULTIPART }));
    expect(readMultipart(await deferred.text())).toHaveLength(2);
    const ticks = await server.handle(
      post({ documentId: "ticks" }, { accept: "text/event-stream" }),
    );
    expect(readSse(await ticks.text()).names).toEqual(["next", "next", "complete"]);
  });
});
