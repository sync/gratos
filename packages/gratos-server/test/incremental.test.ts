// incremental() (docs/plan.html M4b): @defer and @stream added at startup, the execution of a
// query on such a schema, the multipart/mixed wire format, masking and reporting of deferred
// errors, aborts and the mutation rule.
import { describe, expect, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import {
  CLIENT_CLOSED_REQUEST,
  createServer,
  GqlError,
  incremental,
  mapPayloadErrors,
  maskErrors,
  payloadErrors,
  reportErrors,
  serverTiming,
  signalOf,
  withIncrementalDirectives,
} from "../src/index.ts";
import type {
  GqlInfo,
  GqlResult,
  GqlResultError,
  IncrementalPayload,
  Plugin,
} from "../src/index.ts";
import { collectGarbage } from "./support/gc.ts";
import { flush, gate, gql, post, sleep, waitFor } from "./support/http.ts";
import {
  heldQuery,
  incrementalRequest,
  observeResults,
  readInitial,
  respondFrom,
  watchedList,
} from "./support/incremental.ts";
import { makeSchema } from "./support/schema.ts";
import { readApolloMultipart, readMultipart, readSse, wireErrors } from "./support/stream.ts";

const MULTIPART = 'multipart/mixed; boundary="-"; incrementalSpec=v0.2';
const APOLLO_ACCEPT =
  "multipart/mixed;incrementalSpec=v0.2,application/graphql-response+json,application/json;q=0.9";

const SDL = `
  type Item { id: ID! name: String fails: String }
  type Query {
    hello: String
    slow: String
    fails: String
    list: [Int]
    items: [Item]
    watched: [Int]
  }
  type Created { id: ID! detail: String tags: [String] }
  type Mutation { create: Created! }
`;

/** The first part of a query that selects `hello` and defers one fragment on Query. */
const HELLO_PENDING = {
  data: { hello: "world" },
  pending: [{ id: "0", path: [] }],
  hasNext: true,
};

const PREMATURE = "The incremental result ended before its last payload.";

/** A schema with a counter of resolver calls, and hooks to hold the slow ones. */
const fixture = () => {
  const calls: Record<string, number> = {};
  const count = (name: string) => {
    calls[name] = (calls[name] ?? 0) + 1;
  };
  const { hold, fields } = heldQuery(count);
  const watched = { pulls: 0, returns: 0 };
  const schema = makeSchema(SDL, {
    Query: {
      ...fields,
      fails: async () => {
        count("fails");
        await Promise.resolve();
        throw new Error("secret deferred failure");
      },
      watched: () => watchedList(watched, watched),
    },
    Item: {
      fails: () => {
        throw new Error("secret item failure");
      },
    },
    Mutation: {
      create: () => {
        count("create");
        return { id: "c1", detail: "d", tags: ["a", "b"] };
      },
    },
  });
  return { schema, calls, hold, watched };
};

describe("incremental() at startup", () => {
  it("adds @defer and @stream to the schema through replaceSchema", () => {
    const { schema } = fixture();
    expect(buildEngineSchema(schema).schema.directives.get("defer")).toBeUndefined();
    const server = createServer({ schema, plugins: [incremental()] });
    expect(server.control.generation()).toBe(1);
    const added = buildEngineSchema(server.control.schema());
    expect(added.schema.directives.get("defer")).toBeDefined();
    expect(added.schema.directives.get("stream")).toBeDefined();
  });

  it("leaves a schema that already has both alone", () => {
    const { schema } = fixture();
    const withBoth = withIncrementalDirectives(schema);
    expect(withIncrementalDirectives(withBoth)).toBe(withBoth);
    const server = createServer({ schema: withBoth, plugins: [incremental()] });
    expect(server.control.generation()).toBe(0);
  });

  it("keeps the resolvers of the schema it extends", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const sent = await gql(server, "{ hello }");
    expect(sent.body).toEqual({ data: { hello: "world" } });
  });
});

describe("the default executor with incremental()", () => {
  it("a plain query returns data (execute() would throw on a schema with @defer)", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const sent = await gql(server, "{ hello list }", { accept: APOLLO_ACCEPT });
    expect(sent.status).toBe(200);
    expect(sent.headers.get("content-type")).toBe(
      "application/graphql-response+json; charset=utf-8",
    );
    expect(sent.body).toEqual({ data: { hello: "world", list: [1, 2, 3] } });
  });

  it("a plain mutation returns data", async () => {
    const { schema, calls } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const sent = await gql(server, "mutation { create { id } }");
    expect(sent.body).toEqual({ data: { create: { id: "c1" } } });
    expect(calls["create"]).toBe(1);
  });
});

const sendDeferred = incrementalRequest(fixture);
const runDeferred = (query: string, plugins?: ReadonlyArray<Plugin>) =>
  sendDeferred(query, APOLLO_ACCEPT, plugins);

describe("multipart/mixed; incrementalSpec=v0.2", () => {
  it("a @defer response matches its recorded snapshot", async () => {
    const { response, text } = await runDeferred(
      '{ hello ... @defer(label: "later") { items { id name } } }',
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    expect(response.headers.get("cache-control")).toBe("no-cache");
    // Split on CRLF, so the snapshot records the line endings of the framing too.
    expect(text.split("\r\n")).toMatchSnapshot();
    expect(readMultipart(text)).toEqual([
      {
        data: { hello: "world" },
        pending: [{ id: "0", path: [], label: "later" }],
        hasNext: true,
      },
      {
        incremental: [
          {
            id: "0",
            data: {
              items: [
                { id: "1", name: "one" },
                { id: "2", name: "two" },
              ],
            },
          },
        ],
        completed: [{ id: "0" }],
        hasNext: false,
      },
    ]);
  });

  it("a @stream response matches its recorded snapshot", async () => {
    const { response, text } = await runDeferred("{ list @stream(initialCount: 1) }");
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    // Split on CRLF, so the snapshot records the line endings of the framing too.
    expect(text.split("\r\n")).toMatchSnapshot();
    expect(readMultipart(text)).toEqual([
      { data: { list: [1] }, pending: [{ id: "0", path: ["list"] }], hasNext: true },
      { incremental: [{ id: "0", items: [2] }], hasNext: true },
      { incremental: [{ id: "0", items: [3] }], hasNext: true },
      { completed: [{ id: "0" }], hasNext: false },
    ]);
  });

  it("Apollo Client reads the initial result while the deferred work is still blocked", async () => {
    const { schema, hold } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const response = await server.handle(
      post({ query: "{ hello ... @defer { slow } }" }, { accept: APOLLO_ACCEPT }),
    );
    const reader = response.body?.getReader();
    if (reader === undefined) {
      throw new Error("no body");
    }
    const decoder = new TextDecoder();
    // The first chunk alone, while the deferred resolver is held: nothing more can arrive yet.
    const first = await reader.read();
    const head = decoder.decode(first.value, { stream: true });
    expect(readApolloMultipart(head)).toEqual({
      parts: [HELLO_PENDING],
      closed: false,
    });
    hold.resolve();
    let text = head;
    for (let read = await reader.read(); read.done !== true; read = await reader.read()) {
      text += decoder.decode(read.value, { stream: true });
    }
    expect(readApolloMultipart(text)).toEqual({
      parts: [
        HELLO_PENDING,
        {
          incremental: [{ id: "0", data: { slow: "slow" } }],
          completed: [{ id: "0" }],
          hasNext: false,
        },
      ],
      closed: true,
    });
  });

  it("an operation that defers nothing at run time (if: false) is one JSON result", async () => {
    const { response, text } = await runDeferred("{ hello ... @defer(if: false) { list } }");
    expect(response.headers.get("content-type")).toBe(
      "application/graphql-response+json; charset=utf-8",
    );
    expect(JSON.parse(text)).toEqual({ data: { hello: "world", list: [1, 2, 3] } });
  });

  it("goes through serverTiming (onResponse once, headers changed, body kept)", async () => {
    const responses: Array<number> = [];
    const counter: Plugin = {
      onResponse: (response) => {
        responses.push(response.status);
      },
    };
    const { response, text } = await runDeferred("{ hello ... @defer { list } }", [
      incremental(),
      serverTiming(),
      counter,
    ]);
    expect(responses).toEqual([200]);
    expect(response.headers.get("server-timing")).toContain("total;dur=");
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    expect(readMultipart(text)).toHaveLength(2);
  });

  it("a client that does not accept multipart gets a 406 and the execution is closed", async () => {
    const { schema, watched } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const response = await server.handle(
      post({ query: "{ hello watched @stream(initialCount: 1) }" }, { accept: "application/json" }),
    );
    // The streamed list's source was closed before the 406 was returned.
    expect(watched.returns).toBe(1);
    expect(response.status).toBe(406);
    expect(await response.json()).toEqual({
      errors: [
        { message: "This operation uses @defer or @stream, which needs Accept: multipart/mixed." },
      ],
    });
  });

  it("a range with another incrementalSpec does not accept the multipart response", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const sent = await gql(server, "{ hello ... @defer { list } }", {
      accept: "multipart/mixed;incrementalSpec=v99, application/json",
    });
    expect(sent.status).toBe(406);
  });

  it.each([["multipart/mixed"], ["multipart/*"], ["*/*"], [null]])(
    "Accept %s accepts it",
    async (accept) => {
      const { response, text } = await sendDeferred("{ hello ... @defer { list } }", accept);
      expect(response.headers.get("content-type")).toBe(MULTIPART);
      expect(readMultipart(text)).toHaveLength(2);
    },
  );

  it.each([
    ["the emitted Content-Type itself", MULTIPART],
    ["boundary=- unquoted", "multipart/mixed;boundary=-;incrementalSpec=v0.2"],
    [
      "a refusal of the range without the boundary, outranked by one with it",
      'multipart/mixed;incrementalSpec=v0.2;q=0, multipart/mixed;boundary="-";incrementalSpec=v0.2',
    ],
  ])("Accept with %s accepts it", async (_name, accept) => {
    const { response, text } = await sendDeferred("{ hello ... @defer { list } }", accept);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    expect(readMultipart(text)).toHaveLength(2);
  });

  it.each([
    ["another boundary", 'multipart/mixed; boundary="graphql"; incrementalSpec=v0.2'],
    ["another parameter", 'multipart/mixed; boundary="-"; incrementalSpec=v0.2; level=1'],
    [
      "multipart/mixed refused, even next to a multipart/* range with every parameter",
      'multipart/*;boundary="-";incrementalSpec=v0.2, multipart/mixed;q=0',
    ],
  ])("Accept with %s does not accept it", async (_name, accept) => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const sent = await gql(server, "{ hello ... @defer { list } }", { accept });
    expect(sent.status).toBe(406);
  });

  it("a JSON range with a boundary does not match", async () => {
    const { schema } = fixture();
    const server = createServer({ schema });
    const sent = await gql(server, "{ hello }", { accept: 'application/json; boundary="-"' });
    expect(sent.status).toBe(406);
  });

  it("a multipart-only client gets a single result as one part", async () => {
    const { response, text } = await sendDeferred(
      "{ hello }",
      "multipart/mixed;incrementalSpec=v0.2",
    );
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    expect(readMultipart(text)).toEqual([{ data: { hello: "world" }, hasNext: false }]);
  });
});

describe("errors in incremental payloads", () => {
  it("a deferred resolver error is masked, and reportErrors sees it unmasked", async () => {
    const reported: Array<string> = [];
    const { text } = await runDeferred(
      "{ hello ... @defer { fails } items @stream(initialCount: 0) { id fails } }",
      [
        incremental(),
        reportErrors((error) => {
          reported.push(error.message);
        }),
        maskErrors(),
      ],
    );
    expect(text).not.toContain("secret");
    const parts = readMultipart(text);
    const messages = parts.flatMap(wireErrors);
    expect(messages.length).toBe(3);
    for (const message of messages) {
      expect(message).toMatchObject({ message: "Unexpected error." });
    }
    expect(reported.toSorted()).toEqual([
      "secret deferred failure",
      "secret item failure",
      "secret item failure",
    ]);
  });

  it("a result hook that throws on the initial payload fails the request and stops the deferred work", async () => {
    const { schema, hold } = fixture();
    const errors: Array<unknown> = [];
    const server = createServer({
      schema,
      logger: { warn: () => undefined, error: (_message, details) => errors.push(details) },
      plugins: [
        incremental(),
        {
          onResult: () => {
            throw new Error("hook failure");
          },
        },
      ],
    });
    const request = post({ query: "{ hello ... @defer { slow } }" }, { accept: APOLLO_ACCEPT });
    const response = await server.handle(request);
    hold.resolve();
    expect(response.status).toBe(500);
    expect(signalOf(request)?.aborted).toBe(true);
    expect(errors).toHaveLength(1);
  });

  it("a client that accepts multipart and SSE but no JSON gets the failing hook's 500 as SSE events", async () => {
    const { schema, hold } = fixture();
    const server = createServer({
      schema,
      logger: { warn: () => undefined, error: () => undefined },
      plugins: [
        incremental(),
        {
          onResult: () => {
            throw new Error("hook failure");
          },
        },
      ],
    });
    const request = post(
      { query: "{ hello ... @defer { slow } }" },
      { accept: "multipart/mixed, text/event-stream" },
    );
    const response = await server.handle(request);
    hold.resolve();
    // The deferred work was stopped (the core signal aborted), but the client is still there.
    expect(signalOf(request)?.aborted).toBe(true);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    const { names, payloads } = readSse(await response.text());
    expect(names).toEqual(["next", "complete"]);
    expect(payloads).toEqual([
      { errors: [{ message: "Unexpected error.", extensions: { http: { status: 500 } } }] },
    ]);
  });

  it("an onResult replacement cannot drop hasNext", async () => {
    const { text } = await runDeferred("{ hello ... @defer { list } }", [
      incremental(),
      { onResult: (payload) => ({ data: payload.data ?? null }) },
    ]);
    expect(readMultipart(text).map((part) => part.hasNext)).toEqual([true, false]);
  });

  it("a source that fails after a payload: the core signal aborts before return(), so a cleanup waiting on it ends", async () => {
    const closed = gate();
    const controller = new AbortController();
    const later: IncrementalPayload = {
      incremental: [{ id: "0", data: { later: "later" } }],
      hasNext: true,
    };
    let pulls = 0;
    const response = respondFrom(
      { data: { hello: "world" } },
      {
        next: async () => {
          pulls += 1;
          if (pulls === 1) {
            return { done: false, value: { result: later, hasNext: true } };
          }
          throw new Error("source failed");
        },
        // A source that releases what it holds once the core signal aborts.
        return: async () => {
          const { signal } = controller;
          if (!signal.aborted) {
            await new Promise((resolve) => {
              signal.addEventListener("abort", resolve, { once: true });
            });
          }
          closed.resolve();
        },
      },
      "incrementalSpec=v0.2",
      { controller },
    );
    const { parts, closed: ended } = readApolloMultipart(await response.text());
    expect(ended).toBe(true);
    expect(parts.at(-1)).toEqual({ errors: [{ message: "source failed" }], hasNext: false });
    const timedOut = sleep(1000).then(() => "return() hangs");
    expect(await Promise.race([closed.promise.then(() => "closed"), timedOut])).toBe("closed");
    expect(controller.signal.aborted).toBe(true);
  });

  it("an incremental result that ends after a hasNext: true part gets a terminal error part", async () => {
    const seen: Array<GqlResult> = [];
    const later: IncrementalPayload = {
      incremental: [{ id: "0", data: { later: "later" } }],
      hasNext: true,
    };
    const payloads = [{ result: later, hasNext: true }];
    const response = respondFrom(
      { data: { hello: "world" } },
      {
        // Ends without a hasNext: false payload.
        next: async () => {
          const value = payloads.shift();
          return value === undefined ? { done: true, value: undefined } : { done: false, value };
        },
        return: () => Promise.resolve(),
      },
      "incrementalSpec=v0.2",
      {
        process: (payload) => {
          seen.push(payload);
          return payload;
        },
      },
    );
    const { parts, closed } = readApolloMultipart(await response.text());
    expect(closed).toBe(true);
    expect(parts).toEqual([
      { data: { hello: "world" }, hasNext: true },
      { incremental: [{ id: "0", data: { later: "later" } }], hasNext: true },
      { errors: [{ message: PREMATURE }], hasNext: false },
    ]);
    // The result hooks see it too.
    expect(seen.flatMap(payloadErrors).map((error) => error.message)).toEqual([PREMATURE]);
  });
});

describe("payloadErrors and mapPayloadErrors", () => {
  const deferred = new GqlError("deferred");
  const own = new GqlError("own");
  const payload = {
    errors: [own],
    incremental: [
      { id: "0", data: {}, errors: [deferred] },
      { id: "1", items: [1] },
    ],
    hasNext: true,
  };

  it("reads the payload's own errors, then each incremental entry's", () => {
    expect(payloadErrors(payload)).toEqual([own, deferred]);
    expect(payloadErrors({ data: {} })).toEqual([]);
  });

  it("reads an entry with more errors than a call takes arguments", () => {
    const errors = Array.from({ length: 200_000 }, () => deferred);
    const large: IncrementalPayload = {
      incremental: [{ id: "0", data: {}, errors }],
      hasNext: false,
    };
    expect(payloadErrors(large)).toHaveLength(errors.length);
  });

  it("returns the same payload when nothing changes, else a copy that keeps every field", () => {
    expect(mapPayloadErrors(payload, (error) => error)).toBe(payload);
    const renamed = mapPayloadErrors(payload, (error) =>
      error === deferred ? new GqlError("renamed") : error,
    );
    expect(renamed).not.toBe(payload);
    expect(renamed.hasNext).toBe(true);
    expect(renamed.errors?.[0]).toBe(own);
    expect(renamed.incremental?.[1]).toBe(payload.incremental[1]);
    expect(payloadErrors(renamed).map(({ message }) => message)).toEqual(["own", "renamed"]);
  });
});

describe("aborts", () => {
  it("an abort during an in-flight query is caught, not reported, and onResponse still runs", async () => {
    const { schema, hold } = fixture();
    const reported: Array<GqlResultError> = [];
    const responses: Array<number> = [];
    const server = createServer({
      schema,
      plugins: [
        incremental(),
        reportErrors((error) => {
          reported.push(error);
        }),
        {
          onResponse: (response) => {
            responses.push(response.status);
          },
        },
      ],
    });
    const client = new AbortController();
    const pending = server.handle(post({ query: "{ slow }" }, { signal: client.signal }));
    await flush();
    client.abort();
    const response = await pending;
    hold.resolve();
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(responses).toEqual([CLIENT_CLOSED_REQUEST]);
    expect(reported).toEqual([]);
  });

  it("a client that leaves while onResponse runs gets nothing: no initial result, no closing delimiter", async () => {
    const { schema, hold } = fixture();
    const inResponse = gate();
    const leave = gate();
    const seen: Array<unknown> = [];
    const server = createServer({
      schema,
      plugins: [
        incremental(),
        {
          onResult: (payload) => {
            seen.push(payload);
          },
          onResponse: async () => {
            inResponse.resolve();
            await leave.promise;
          },
        },
      ],
    });
    const client = new AbortController();
    const request = post(
      { query: "{ hello ... @defer { slow } }" },
      { accept: APOLLO_ACCEPT, signal: client.signal },
    );
    const pending = server.handle(request);
    await inResponse.promise;
    client.abort();
    leave.resolve();
    const response = await pending;
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    expect(await response.text()).toBe("");
    expect(signalOf(request)?.aborted).toBe(true);
    hold.resolve();
    await flush();
    // Only the initial result went through the hooks (before the client left).
    expect(seen).toHaveLength(1);
  });

  it("a client that cancels after the initial payload stops the deferred work quietly", async () => {
    const { schema, hold } = fixture();
    const { server, reported, seen } = observeResults(schema);
    const request = post({ query: "{ hello ... @defer { slow } }" }, { accept: APOLLO_ACCEPT });
    const response = await server.handle(request);
    const { text, reader } = await readInitial(response);
    expect(readMultipart(text)).toEqual([HELLO_PENDING]);
    await reader.cancel();
    expect(signalOf(request)?.aborted).toBe(true);
    hold.resolve();
    await flush();
    expect(seen).toHaveLength(1);
    expect(reported).toEqual([]);
  });
});

describe("a deferred resolver after a garbage collection", () => {
  it("still gets the Request signal's abort, with only the body held", async () => {
    // As a platform does: it keeps the multipart body it sends, not the Request. Nothing else
    // tracks an incremental response, so the body's own closures must keep the Request reachable
    // for its signal to follow the client's.
    const cleanups: Array<string> = [];
    const waiting = gate();
    const schema = makeSchema("type Query { hello: String waits: String }", {
      Query: {
        hello: () => "world",
        waits: (_s: unknown, _a: unknown, _c: unknown, info: GqlInfo) =>
          new Promise((_resolve, reject) => {
            waiting.resolve();
            info.signal.addEventListener("abort", () => {
              cleanups.push("waits");
              reject(new Error("aborted"));
            });
          }),
      },
    });
    const server = createServer({ schema, plugins: [incremental()] });
    const client = new AbortController();
    const response = await server.handle(
      post(
        { query: "{ hello ... @defer { waits } }" },
        { accept: APOLLO_ACCEPT, signal: client.signal },
      ),
    );
    const { text, reader } = await readInitial(response);
    expect(readMultipart(text)).toEqual([HELLO_PENDING]);
    // The deferred work runs as the body is pulled.
    const next = reader.read();
    await waiting.promise;
    await collectGarbage();
    client.abort();
    await waitFor(() => cleanups.includes("waits"), "the deferred resolver never saw the abort");
    expect((await next).done).toBe(true);
  });
});

describe("regression: no @defer or @stream on mutations", () => {
  const documents: ReadonlyArray<readonly [string, string]> = [
    ["a nested @defer", "mutation { create { id ... @defer { detail } } }"],
    ["a nested @stream", "mutation { create { id tags @stream(initialCount: 0) } }"],
    [
      "a nested @defer through two levels of named fragments",
      `mutation M { create { ...Outer } }
       fragment Outer on Created { id ...Inner }
       fragment Inner on Created { ... @defer { detail } }`,
    ],
    [
      "a nested @stream through two levels of named fragments",
      `mutation M { create { ...Outer } }
       fragment Outer on Created { id ...Inner }
       fragment Inner on Created { tags @stream(initialCount: 0) }`,
    ],
  ];

  it.each(documents)(
    "%s gets a 400 validation error and no resolver runs",
    async (_name, query) => {
      const { schema, calls } = fixture();
      const server = createServer({ schema, plugins: [incremental()] });
      const sent = await gql(server, query, { accept: "application/graphql-response+json" });
      expect(sent.status).toBe(400);
      expect(sent.body?.data).toBeUndefined();
      expect(sent.error?.message).toMatch(
        /^@(defer|stream) is not supported on mutations: remove it from mutation/,
      );
      expect(calls["create"]).toBeUndefined();
    },
  );

  it.each(documents)(
    "%s is rejected on a schema that already has the directives, without incremental()",
    async (_name, query) => {
      const { schema, calls } = fixture();
      const server = createServer({ schema: withIncrementalDirectives(schema) });
      const sent = await gql(server, query, { accept: APOLLO_ACCEPT });
      expect(sent.status).toBe(400);
      expect(sent.error?.message).toMatch(
        /^@(defer|stream) is not supported on mutations: remove it from mutation/,
      );
      expect(calls["create"]).toBeUndefined();
      // drain() has nothing to wait for: no deferred mutation work was left behind.
      await server.control.drain();
    },
  );

  it("a query using the same fragments is still served incrementally", async () => {
    const { response, text } = await runDeferred(
      "{ items { ...Outer } } fragment Outer on Item { id ...Inner } fragment Inner on Item { ... @defer { name } }",
    );
    expect(response.headers.get("content-type")).toBe(MULTIPART);
    const { parts, closed } = readApolloMultipart(text);
    expect(closed).toBe(true);
    expect(parts).toEqual([
      {
        data: { items: [{ id: "1" }, { id: "2" }] },
        pending: [
          { id: "0", path: ["items", 0] },
          { id: "1", path: ["items", 1] },
        ],
        hasNext: true,
      },
      {
        incremental: [
          { id: "0", data: { name: "one" } },
          { id: "1", data: { name: "two" } },
        ],
        completed: [{ id: "0" }, { id: "1" }],
        hasNext: false,
      },
    ]);
  });
});

describe("a query that defers nothing", () => {
  it.each([
    ["in a document of its own", "{ hello }", undefined],
    [
      "beside another operation that does",
      "query Plain { ...A } query Deferred { ...B } fragment A on Query { hello } fragment B on Query { ... @defer { list } }",
      "Plain",
    ],
  ])(
    "is one JSON result on a server with incremental(), %s",
    async (_name, query, operationName) => {
      const { schema } = fixture();
      const server = createServer({ schema, plugins: [incremental()] });
      const sent = await gql(server, query, {
        accept: APOLLO_ACCEPT,
        ...(operationName === undefined ? null : { operationName }),
      });
      expect(sent.headers.get("content-type")).toMatch(/^application\/graphql-response\+json/);
      expect(sent.body).toEqual({ data: { hello: "world" } });
    },
  );
});
