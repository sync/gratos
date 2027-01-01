// The hook contract (docs/plan.html M4a, "Contract types"): a test for each hook.
import { describe, expect, it, vi } from "vitest";

import { Kind } from "../src/engine/graphql.ts";
import type { Operation, Schema, ValidationRule } from "../src/engine/graphql.ts";
import { createServer, GqlError, gqlError, incremental, signalOf } from "../src/index.ts";
import type { GqlResult, GqlResultError, Phase, Plugin, Server } from "../src/index.ts";
import { flush, gate, gql, post, send, URL_, waitFor } from "./support/http.ts";
import type { Sent } from "./support/http.ts";
import { basicSchema, makeSchema } from "./support/schema.ts";
import { readUntil } from "./support/stream.ts";

const silent = { warn: () => {}, error: () => {} };

describe("onServer", () => {
  it("runs once at startup with the schema and control", () => {
    const schema = basicSchema();
    const onServer = vi.fn();
    const server = createServer({ schema, plugins: [{ onServer }] });
    expect(onServer).toHaveBeenCalledTimes(1);
    expect(onServer.mock.calls[0]?.[0].schema).toBe(schema);
    expect(onServer.mock.calls[0]?.[0].control).toBe(server.control);
  });

  it("can replace the schema; an async hook delays requests until it is done", async () => {
    const next = basicSchema({ Query: { count: () => 2 } });
    const started = gate();
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onServer: async ({ control }) => {
            await started.promise;
            control.replaceSchema(next);
          },
        },
      ],
    });
    const pending = gql(server, "{ count }");
    started.resolve();
    expect((await pending).body).toEqual({ data: { count: 2 } });
    expect(server.control.generation()).toBe(1);
  });

  it("once an async startup is done, a request keeps the schema it pinned at handle() entry", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onServer: () => Promise.resolve() }],
    });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    // Started before replaceSchema: it finishes on generation 0.
    const pending = gql(server, "{ count }");
    server.control.replaceSchema(basicSchema({ Query: { count: () => 2 } }));
    expect((await pending).body).toEqual({ data: { count: 1 } });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 2 } });
  });

  it("a synchronous throw fails createServer", () => {
    expect(() =>
      createServer({
        schema: basicSchema(),
        plugins: [
          {
            onServer: () => {
              throw new Error("bad plugin");
            },
          },
        ],
      }),
    ).toThrow("bad plugin");
  });

  it("an async failure answers requests with a 500", async () => {
    const server = createServer({
      schema: basicSchema(),
      logger: silent,
      plugins: [{ onServer: () => Promise.reject(new Error("bad plugin")) }],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(500);
    expect(sent.error?.message).toBe("Unexpected error.");
  });
});

const refusingReady = (message: string): Plugin => ({
  onReady: () => {
    throw new Error(message);
  },
});

/** A rule that refuses the field `missing`. */
const refusingRule: ValidationRule = (context) => ({
  enter: (node) => {
    if (node.kind === Kind.Field && node.name === "missing") {
      context.report("no fields named missing");
    }
  },
});

/** A rule with a graphql-js visitor. (The types refuse one that has nothing but `Field`.) */
const graphqlJsRule: ValidationRule = () =>
  Object.assign({ enter: () => undefined }, { Field: () => undefined });

it("a rule written for graphql-js fails the request: its visitor would never be called", async () => {
  const logged: Array<unknown> = [];
  const server = createServer({
    schema: basicSchema(),
    plugins: [{ validationRules: [graphqlJsRule] }],
    logger: { warn: () => {}, error: (...args) => logged.push(...args) },
  });
  const { status, body } = await gql(server, "{ count }");
  expect(status).toBe(500);
  expect(body).toMatchObject({ errors: [{ message: "Unexpected error." }] });
  expect(logged.map(String).join(" ")).toContain('has "Field", which is never called');
});

/** A rule that reports each field, in every way `report` can be called. */
const reportingRule: ValidationRule = (context) => ({
  enter: (node) => {
    if (node.kind === Kind.Field) {
      const at = `${context.frame.parentType?.name ?? ""}.${node.name}`;
      context.report("plain");
      context.report("at", at);
      context.report("coded", undefined, { code: "CODED" });
      context.report("both", at, { code: "BOTH" });
      context.report("odd", "#0");
    }
  },
});

it("a rule's report keeps its coordinate and extensions, beside the engine's own errors", async () => {
  const server = createServer({
    schema: basicSchema(),
    plugins: [{ validationRules: [reportingRule] }],
  });
  const { status, body } = await gql(server, "{ missing }");
  expect(status).toBe(400);
  expect(body?.errors).toHaveLength(6);
  expect(body?.errors).toEqual(
    expect.arrayContaining([
      { message: "Field missing is not defined on Query.", extensions: { coordinate: "Query" } },
      { message: "plain" },
      { message: "at", extensions: { coordinate: "Query.missing" } },
      { message: "coded", extensions: { code: "CODED" } },
      { message: "both", extensions: { code: "BOTH", coordinate: "Query.missing" } },
      { message: "odd", extensions: { coordinate: "#0" } },
    ]),
  );
});

/** A rule that refuses mutations, and takes its context apart. */
const readOnly: ValidationRule = (context) => ({
  enter: (node) => {
    const { report, ...state } = context;
    if (
      node.kind === Kind.Field &&
      state.definition?.kind === Kind.Operation &&
      state.definition.operation === "mutation"
    ) {
      report("Read only.", undefined, { code: "CLOSED" });
    }
  },
});

it("a rule may take its context apart, where the visit is", async () => {
  let writes = 0;
  const schema = makeSchema("type Query { a: Int } type Mutation { write: Int }", {
    Query: { a: () => 1 },
    Mutation: { write: () => (writes += 1) },
  });
  const server = createServer({ schema, plugins: [{ validationRules: [readOnly] }] });
  expect((await gql(server, "{ a }")).body).toEqual({ data: { a: 1 } });
  const { status, body } = await gql(server, "mutation { write }");
  expect(status).toBe(400);
  expect(body).toEqual({ errors: [{ message: "Read only.", extensions: { code: "CLOSED" } }] });
  expect(writes).toBe(0);
});

describe("onReady", () => {
  it("runs once at startup, after every onServer hook, on the schema startup leaves", () => {
    const calls: Array<string> = [];
    const seen: Array<{ schema: Schema; errors: ReadonlyArray<string> }> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          validationRules: [refusingRule],
          onReady: ({ schema, validate }) => {
            calls.push("onReady");
            const errors = [
              "{ missing }",
              "{ count",
              "mutation { ... @defer { bump } }",
              "{ count }",
            ].map((query) =>
              validate(query)
                .map(({ message }) => message)
                .join(" "),
            );
            seen.push({ schema, errors });
            return undefined;
          },
        },
        // Listed after the onReady plugin: it still runs first.
        incremental(),
        {
          onServer: () => {
            calls.push("onServer");
          },
        },
      ],
    });
    expect(calls).toEqual(["onServer", "onReady"]);
    expect(seen).toHaveLength(1);
    // incremental()'s replaceSchema ran no onReady; the one call has its schema.
    expect(server.control.generation()).toBe(1);
    expect(seen[0]?.schema.directives.has("defer")).toBe(true);
    // The engine's rules, the plugin's own, and the core's on a schema with @defer.
    expect(seen[0]?.errors).toEqual([
      "Field missing is not defined on Query. no fields named missing",
      "Syntax Error: Expected a name.",
      "Directive @defer cannot be used on a mutation or subscription root selection. @defer is not supported on mutations: remove it from mutation.",
      "",
    ]);
  });

  it("validates with the server's maxTokens", () => {
    let errors: ReadonlyArray<GqlResultError> = [];
    createServer({
      schema: basicSchema(),
      maxTokens: 2,
      plugins: [
        {
          onReady: ({ validate }) => {
            errors = validate("{ count }");
            return undefined;
          },
        },
      ],
    });
    expect(errors.map(({ message }) => message)).toEqual([
      "Syntax Error: The document has more than 2 tokens.",
    ]);
  });

  it("a refusal at a synchronous startup throws from createServer", () => {
    expect(() =>
      createServer({ schema: basicSchema(), plugins: [refusingReady("not ready")] }),
    ).toThrow("not ready");
  });

  it("a refusal after an async onServer fails the startup: every request gets a 500, logged once", async () => {
    const errors: Array<unknown> = [];
    const logger = { warn: () => {}, error: (...args: Array<unknown>) => errors.push(args) };
    const onReady = vi.fn((): undefined => {
      throw new Error("not ready");
    });
    const server = createServer({
      schema: basicSchema(),
      logger,
      plugins: [{ onServer: () => Promise.resolve() }, { onReady }],
    });
    expect(onReady).not.toHaveBeenCalled();
    const first = await gql(server, "{ count }");
    const second = await gql(server, "{ count }");
    expect([first.status, second.status]).toEqual([500, 500]);
    expect(first.error?.message).toBe("Unexpected error.");
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toEqual(["gratos-server: the startup failed.", new Error("not ready")]);
  });

  it("an async onServer's own failure is logged once too", async () => {
    const errors: Array<unknown> = [];
    const server = createServer({
      schema: basicSchema(),
      logger: { warn: () => {}, error: (...args: Array<unknown>) => errors.push(args) },
      plugins: [{ onServer: () => Promise.reject(new Error("bad plugin")) }],
    });
    expect((await gql(server, "{ count }")).status).toBe(500);
    expect((await gql(server, "{ count }")).status).toBe(500);
    expect(errors).toEqual([["gratos-server: the startup failed.", new Error("bad plugin")]]);
  });

  it("requests wait for it during an async startup, and then run", async () => {
    const started = gate();
    const onReady = vi.fn((): undefined => undefined);
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onServer: () => started.promise }, { onReady }],
    });
    const pending = gql(server, "{ count }");
    await flush();
    expect(onReady).not.toHaveBeenCalled();
    started.resolve();
    expect((await pending).body).toEqual({ data: { count: 1 } });
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("checks a replaceSchema after startup before it publishes; a refusal keeps the current schema", async () => {
    let refuse = false;
    let checked = 0;
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onReady: () => {
            checked += 1;
            if (refuse) {
              throw new Error("refused");
            }
            return undefined;
          },
        },
      ],
    });
    const current = server.control.schema();
    const next = basicSchema({ Query: { count: () => 2 } });
    refuse = true;
    expect(() => {
      server.control.replaceSchema(next);
    }).toThrow("refused");
    expect(checked).toBe(2);
    expect(server.control.schema()).toBe(current);
    expect(server.control.generation()).toBe(0);
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    refuse = false;
    server.control.replaceSchema(next);
    expect(server.control.generation()).toBe(1);
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 2 } });
    expect(checked).toBe(3);
  });

  it("runs every hook, in list order, and stops at the first refusal", () => {
    const calls: Array<string> = [];
    const hook =
      (name: string, refuse = false) =>
      (): undefined => {
        calls.push(name);
        if (refuse) {
          throw new Error(name);
        }
        return undefined;
      };
    expect(() =>
      createServer({
        schema: basicSchema(),
        plugins: [{ onReady: hook("a") }, { onReady: hook("b", true) }, { onReady: hook("c") }],
      }),
    ).toThrow("b");
    expect(calls).toEqual(["a", "b"]);
  });
});

describe("onRequest", () => {
  it("runs first and can answer the request; onResponse still runs", async () => {
    const onResponse = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onRequest: (request) =>
            request.method === "GET" ? new Response("ok", { status: 200 }) : undefined,
        },
        { onResponse },
      ],
    });
    const response = await server.handle(new Request(URL_));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(onResponse).toHaveBeenCalledTimes(1);
    expect((await gql(server, "{ count }")).status).toBe(200);
  });
});

describe("onParams", () => {
  it("can replace the params", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onParams: (params) => ({ ...params, query: "{ hello }" }) }],
    });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { hello: "hello world" } });
  });

  it("runs before the no-query check (a hash-only request can get a query)", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onParams: (params) =>
            params.query === undefined ? { ...params, query: "{ count }" } : undefined,
        },
      ],
    });
    const sent = await send(server, post({ extensions: { id: "x" } }));
    expect(sent.body).toEqual({ data: { count: 1 } });
  });

  it("a throw becomes a 400 GraphQL error response", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onParams: () => {
            throw new Error("bad params");
          },
        },
      ],
    });
    const sent = await gql(server, "{ count }", { accept: "application/json" });
    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({ errors: [{ message: "bad params" }] });
  });

  it("a thrown GqlError keeps its extensions", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onParams: () => Promise.reject(new GqlError("nope", { extensions: { code: "X" } })),
        },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({ errors: [{ message: "nope", extensions: { code: "X" } }] });
  });

  it("a throw is a 400 even when the error carries another status (gqlError)", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onParams: () => {
            throw gqlError("Bad params", 422, { code: "BAD_PARAMS" });
          },
        },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({
      errors: [
        { message: "Bad params", extensions: { code: "BAD_PARAMS", http: { status: 422 } } },
      ],
    });
  });
});

describe("onPhase", () => {
  it("gets parse and validate with times on a cache miss, in order", async () => {
    const phases: Array<Phase> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onPhase: (phase) => void phases.push(phase) }],
    });
    await gql(server, "{ count }");
    expect(phases.map(({ name }) => name)).toEqual(["parse", "validate"]);
    const [parse, validate] = phases;
    expect(parse!.start).toBeLessThanOrEqual(parse!.end);
    expect(parse!.end).toBeLessThanOrEqual(validate!.start);
    expect(validate!.start).toBeLessThanOrEqual(validate!.end);
  });

  it("gets parse alone for a syntax error, and parse + validate for an invalid document", async () => {
    const names: Array<string> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onPhase: ({ name }) => void names.push(name) }],
    });
    await gql(server, "{ count");
    expect(names).toEqual(["parse"]);
    await gql(server, "{ nope }");
    expect(names).toEqual(["parse", "parse", "validate"]);
  });

  it("is synchronous: a Promise-returning hook does not typecheck", () => {
    const plugin: Plugin = {
      // @ts-expect-error onPhase is a hot-loop hook and must be synchronous.
      onPhase: async () => {},
    };
    expect(plugin.onPhase).toBeDefined();
  });
});

describe("onContext", () => {
  it("gets the context, the request and the resolved operation", async () => {
    const onContext = vi.fn();
    const context = vi.fn((_request: Request, input: { operation: Operation }) => ({
      user: "ada",
      operation: input.operation,
    }));
    const server = createServer({ schema: basicSchema(), context, plugins: [{ onContext }] });
    const request = post({ query: "query A { count } mutation B { bump }", operationName: "B" });
    await server.handle(request);
    const [ctx, seenRequest, operation] = onContext.mock.calls[0]!;
    expect(ctx).toEqual({ user: "ada", operation });
    expect(seenRequest).toBe(request);
    expect(operation.operation).toBe("mutation");
    expect(operation.name).toBe("B");
    expect(context.mock.calls[0]?.[0]).toBe(request);
  });

  it("runs after the context factory and before execution", async () => {
    const order: Array<string> = [];
    const server = createServer({
      schema: basicSchema({ Query: { count: () => order.push("resolve") } }),
      context: () => {
        order.push("context");
        return {};
      },
      plugins: [{ onContext: () => void order.push("onContext") }],
    });
    await gql(server, "{ count }");
    expect(order).toEqual(["context", "onContext", "resolve"]);
  });

  it("a thrown GqlError (from the factory or onContext) answers with it", async () => {
    const server = createServer({
      schema: basicSchema(),
      context: () => {
        throw gqlError("Not signed in", 401);
      },
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(401);
    expect(sent.error?.message).toBe("Not signed in");
  });

  it("any other throw is a masked 500", async () => {
    const error = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      logger: { warn: () => {}, error },
      plugins: [{ onContext: () => Promise.reject(new Error("db down")) }],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(500);
    expect(sent.body?.errors).toEqual([
      { message: "Unexpected error.", extensions: { http: { status: 500 } } },
    ]);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("onExecute", () => {
  it("gets the operation, its document and text, the variables and the schema", async () => {
    const onExecute = vi.fn();
    const onReady = vi.fn(() => undefined);
    const server = createServer({ schema: basicSchema(), plugins: [{ onExecute, onReady }] });
    const query = "query A($v: Int!) { n(value: $v) } query B { count }";
    const request = post({ query, operationName: "A", variables: { v: 3 } });
    await server.handle(request);
    const [input] = onExecute.mock.calls[0]!;
    expect(input.operation.name).toBe("A");
    expect(input.operationName).toBe("A");
    expect(input.document.definitions).toHaveLength(2);
    expect(input.query).toBe(query);
    expect(input.variables).toEqual({ v: 3 });
    expect(input.request).toBe(request);
    expect(typeof input.operationKey).toBe("object");
    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ schema: input.schema }));
  });

  it("every hook runs in list order, before any resolver", async () => {
    const calls: Array<string> = [];
    const server = createServer({
      schema: basicSchema({ Query: { count: () => calls.push("resolver") } }),
      plugins: [
        { onExecute: () => void calls.push("first") },
        { onExecute: () => void calls.push("second") },
      ],
    });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 3 } });
    expect(calls).toEqual(["first", "second", "resolver"]);
  });

  it("the last hook's refusal refuses, and no resolver runs", async () => {
    const count = vi.fn(() => 1);
    const server = createServer({
      schema: basicSchema({ Query: { count } }),
      plugins: [
        { onExecute: () => undefined },
        {
          onExecute: () => {
            throw gqlError("refused", 403);
          },
        },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(403);
    expect(count).not.toHaveBeenCalled();
  });

  it("fails the request when a hook returns an executor, as one that denies did before 0.10", async () => {
    const executor = vi.fn(() => ({ errors: [new GqlError("denied")] }));
    const count = vi.fn(() => 1);
    const server = createServer({
      schema: basicSchema({ Query: { count } }),
      // @ts-expect-error onExecute can only refuse: it returns nothing.
      plugins: [{ onExecute: () => executor }],
    });
    expect((await gql(server, "{ count }")).status).toBe(500);
    expect(count).not.toHaveBeenCalled();
    expect(executor).not.toHaveBeenCalled();
  });

  it("a thrown GqlError refuses the operation with its status (else 400)", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: ({ operation }) => {
            if (operation.operation === "mutation") {
              throw new GqlError("no mutations");
            }
            return undefined;
          },
        },
      ],
    });
    const sent = await gql(server, "mutation { bump }");
    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({ errors: [{ message: "no mutations" }] });
  });

  it("is synchronous: a Promise-returning hook does not typecheck", () => {
    const plugin: Plugin = {
      // @ts-expect-error onExecute is a hot-loop hook and must be synchronous.
      onExecute: async () => undefined,
    };
    expect(plugin.onExecute).toBeDefined();
  });
});

/** One item, then an idle pull that only return() settles. Records each close. */
const idleItems = () => {
  const returned: Array<string> = [];
  let pulls = 0;
  const schema = makeSchema("type Query { items: [Int] }", {
    Query: {
      items: () => {
        const release = Promise.withResolvers<IteratorResult<number>>();
        return {
          [Symbol.asyncIterator]: () => ({
            next: () => {
              pulls += 1;
              return pulls === 1 ? Promise.resolve({ done: false, value: 1 }) : release.promise;
            },
            return: () => {
              returned.push("return");
              release.resolve({ done: true, value: undefined });
              return Promise.resolve({ done: true, value: undefined });
            },
          }),
        };
      },
    },
  });
  return { schema, returned, pulls: () => pulls };
};

const streamRequest = (accept: string) =>
  post({ query: "{ items @stream(initialCount: 1) }" }, { accept });

const streamServer = () => {
  const source = idleItems();
  const server = createServer({ schema: source.schema, plugins: [incremental()], logger: silent });
  return { server, ...source };
};

/** Waits, bounded, for the source's `return()` to have been called (`returned` records each call). */
const returnCalled = (returned: ReadonlyArray<string>): Promise<void> =>
  waitFor(() => returned.length > 0, "the source's return() call");

/** Reads the initial result, then leaves a read pending on the idle pull. */
const readToIdlePull = async (
  response: Response,
  pulls: () => number,
): Promise<{ reader: ReadableStreamDefaultReader<Uint8Array>; pending: Promise<unknown> }> => {
  const { reader } = await readUntil(response.body ?? new ReadableStream(), (text) =>
    text.includes('"hasNext":true'),
  );
  const pending = reader.read().catch(() => undefined);
  while (pulls() < 2) {
    await flush();
  }
  return { reader, pending };
};

describe("the close of a @stream source", () => {
  it("closes it once when the body is cancelled", async () => {
    const { server, returned, pulls } = streamServer();
    const request = streamRequest("multipart/mixed");
    const { reader, pending } = await readToIdlePull(await server.handle(request), pulls);
    await reader.cancel();
    await pending;
    expect(signalOf(request)?.aborted).toBe(true);
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
  });

  it("closes it once when the request's signal aborts", async () => {
    const client = new AbortController();
    const { server, returned, pulls } = streamServer();
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed", signal: client.signal },
    );
    const { pending } = await readToIdlePull(await server.handle(request), pulls);
    client.abort();
    await pending;
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
  });

  it("closes it, and aborts the core signal, when the result is never sent (a 406)", async () => {
    const { server, returned } = streamServer();
    const request = streamRequest("application/json");
    expect((await server.handle(request)).status).toBe(406);
    expect(signalOf(request)?.aborted).toBe(true);
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
  });
});

/** A server whose onRequest holds call `n` (from 1) on `holds[n - 1]`, counting the calls. */
const heldServer = (holds: ReadonlyArray<PromiseWithResolvers<void>>) => {
  const warn = vi.fn();
  const calls = { entered: 0 };
  const server = createServer({
    schema: basicSchema(),
    logger: { warn, error: () => {} },
    plugins: [
      {
        onRequest: async () => {
          calls.entered += 1;
          await holds[calls.entered - 1]?.promise;
        },
      },
    ],
  });
  return { server, warn, calls };
};

describe("a Request passed to handle() again", () => {
  it("warns, without blocking, when an earlier call on it is still in flight", async () => {
    const hold = gate();
    const { server, warn, calls } = heldServer([hold]);
    // No body: both calls get as far as they can (a 405) on the same Request.
    const request = new Request(URL_, { method: "GET" });
    const first = server.handle(request);
    try {
      const second = server.handle(request);
      // The second call runs, and answers, while the first is still held.
      await waitFor(() => calls.entered === 2, "the second call's onRequest");
      expect((await second).status).toBe(405);
    } finally {
      hold.resolve();
    }
    expect((await first).status).toBe(405);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("request.clone()");
  });

  it("keeps counting a warned call: a third call that overlaps only the second warns", async () => {
    const holdFirst = gate();
    const holdSecond = gate();
    const { server, warn, calls } = heldServer([holdFirst, holdSecond]);
    const request = new Request(URL_, { method: "GET" });
    try {
      const first = server.handle(request);
      const second = server.handle(request);
      await waitFor(() => calls.entered === 2, "the second call's onRequest");
      holdFirst.resolve();
      await first;
      // The first call has returned; the second is still in flight.
      await server.handle(request);
      expect(warn).toHaveBeenCalledTimes(2);
      holdSecond.resolve();
      await second;
    } finally {
      holdFirst.resolve();
      holdSecond.resolve();
    }
    // None is in flight any more: no warning.
    await server.handle(request);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("replays a POST from a clone taken before the first call; the used POST cannot be", async () => {
    const server = createServer({ schema: basicSchema(), logger: silent });
    const request = post({ query: "{ count }" });
    const replay = request.clone();
    expect((await send(server, request)).body).toEqual({ data: { count: 1 } });
    // handle() read the body: the used POST cannot be cloned, and passed again it is a 400.
    expect(() => request.clone()).toThrow(TypeError);
    expect((await server.handle(request)).status).toBe(400);
    expect((await send(server, replay)).body).toEqual({ data: { count: 1 } });
  });

  it("stops counting a warned call when it ends, even when the logger throws", async () => {
    const hold = gate();
    let warnings = 0;
    const server = createServer({
      schema: basicSchema(),
      logger: {
        warn: () => {
          warnings += 1;
          throw new Error("logger failed");
        },
        error: () => {},
      },
      context: () => hold.promise.then(() => ({})),
    });
    const request = new Request(URL_, { method: "GET" });
    const first = server.handle(request);
    const second = server.handle(request);
    hold.resolve();
    // The throwing warning neither fails the overlapping call nor leaves it counted.
    expect((await second).status).toBe(405);
    expect((await first).status).toBe(405);
    expect(warnings).toBe(1);
    await (await server.handle(request)).text();
    expect(warnings).toBe(1);
  });

  it("does not warn when the Request is reused after the earlier call returned", async () => {
    const warn = vi.fn();
    const server = createServer({ schema: basicSchema(), logger: { warn, error: () => {} } });
    const request = new Request(URL_, { method: "GET" });
    await (await server.handle(request)).text();
    await (await server.handle(request)).text();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("aborts of an unread JSON body", () => {
  it("aborts the core signal when the body is cancelled", async () => {
    const request = post({ query: "{ count }" });
    const response = await createServer({ schema: basicSchema() }).handle(request);
    expect(signalOf(request)?.aborted).toBe(false);
    await response.body?.cancel();
    expect(signalOf(request)?.aborted).toBe(true);
  });

  it("aborts the core signal when the client leaves", async () => {
    const client = new AbortController();
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const response = await createServer({ schema: basicSchema() }).handle(request);
    client.abort();
    expect(signalOf(request)?.aborted).toBe(true);
    await response.body?.cancel();
  });
});

describe("onResult", () => {
  it("gets each payload with the context and can replace it", async () => {
    const ctx = { id: 7 };
    const seen: Array<[GqlResult, unknown]> = [];
    const server = createServer({
      schema: basicSchema(),
      context: () => ctx,
      plugins: [
        {
          onResult: (payload, context) => {
            seen.push([payload, context]);
            return { ...payload, extensions: { seen: true } };
          },
        },
        {
          onResult: (payload) => {
            seen.push([payload, undefined]);
            return undefined;
          },
        },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.body).toEqual({ data: { count: 1 }, extensions: { seen: true } });
    expect(seen[0]).toEqual([{ data: { count: 1 } }, ctx]);
    expect(seen[1]?.[0]).toEqual({ data: { count: 1 }, extensions: { seen: true } });
  });

  it("sees variable-coercion errors (they come from execution)", async () => {
    const onResult = vi.fn();
    const server = createServer({ schema: basicSchema(), plugins: [{ onResult }] });
    await gql(server, "query ($v: Int!) { n(value: $v) }", { variables: { v: "x" } });
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it("does not run for parse or validation errors (nothing executed)", async () => {
    const onResult = vi.fn();
    const server = createServer({ schema: basicSchema(), plugins: [{ onResult }] });
    await gql(server, "{ nope }");
    expect(onResult).not.toHaveBeenCalled();
  });

  it("a hook that fails with an ordinary Error becomes a 500 result that onResult sees", async () => {
    const onResult = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: () => {
            throw new Error("hook bug");
          },
        },
        { onResult },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(500);
    expect(onResult.mock.calls[0]?.[0].errors[0].originalError.message).toBe("hook bug");
  });

  it("is synchronous: a Promise-returning hook does not typecheck", () => {
    const plugin: Plugin = {
      // @ts-expect-error onResult is a hot-loop hook and must be synchronous.
      onResult: async () => undefined,
    };
    expect(plugin.onResult).toBeDefined();
  });
});

describe("onResponse", () => {
  const paths: ReadonlyArray<[string, (server: Server) => Promise<Response | Sent>]> = [
    ["a success", (server) => gql(server, "{ count }")],
    ["a 405", (server) => server.handle(new Request(URL_))],
    [
      "a 415",
      (server) => send(server, post({ query: "{ count }" }, { contentType: "text/plain" })),
    ],
    ["a 406", (server) => send(server, post({ query: "{ count }" }, { accept: "text/html" }))],
    ["a 400 body", (server) => send(server, post("nope"))],
    ["a parse error", (server) => gql(server, "{")],
    ["a validation error", (server) => gql(server, "{ nope }")],
    [
      "a context failure",
      (server) => gql(server, "query fail { count }", { operationName: "fail" }),
    ],
  ];

  it.each(paths)("runs exactly once on %s", async (_name, run) => {
    const onResponse = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      logger: silent,
      context: (_request, { params }) => {
        if (params.operationName === "fail") {
          throw new Error("context failed");
        }
        return {};
      },
      plugins: [{ onResponse }],
    });
    await run(server);
    expect(onResponse).toHaveBeenCalledTimes(1);
  });

  it("gets the response, the request and the context, and can replace the response", async () => {
    const ctx = { id: 1 };
    const onResponse = vi.fn((response: Response, _request: Request, _ctx: unknown) => {
      const headers = new Headers(response.headers);
      headers.set("x-seen", "yes");
      return new Response(response.body, { status: response.status, headers });
    });
    const server = createServer({
      schema: basicSchema(),
      context: () => ctx,
      plugins: [{ onResponse }],
    });
    const request = post({ query: "{ count }" });
    const response = await server.handle(request);
    expect(response.headers.get("x-seen")).toBe("yes");
    expect(await response.json()).toEqual({ data: { count: 1 } });
    expect(onResponse.mock.calls[0]?.[1]).toBe(request);
    expect(onResponse.mock.calls[0]?.[2]).toBe(ctx);
  });

  it("a throwing hook is logged and the next hook still runs", async () => {
    const error = vi.fn();
    const second = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      logger: { warn: () => {}, error },
      plugins: [
        {
          onResponse: () => {
            throw new Error("hook bug");
          },
        },
        { onResponse: second },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(200);
    expect(second).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

/** What reached the console while `run` ran. */
const consoleDuring = async (run: (entries: ReadonlyArray<unknown>) => Promise<void>) => {
  const toConsole = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await run(toConsole.mock.calls);
    // A rejection is handled a few microtasks later; Vitest fails on one that is not.
    await flush();
    return toConsole.mock.calls;
  } finally {
    toConsole.mockRestore();
  }
};

describe("a logger that fails", () => {
  const down = new Error("the log sink is down");
  const failing = {
    throws: () => {
      throw down;
    },
    rejects: () => Promise.reject(down),
  };
  const failure = new Error("the app failed");
  const throwing = () => {
    throw failure;
  };

  describe.each(["throws", "rejects"] as const)("(it %s)", (how) => {
    const logger = { warn: failing[how], error: failing[how] };

    it("does not change the answer to a failed request, and its entry goes to the console", async () => {
      const server = createServer({ schema: basicSchema(), logger, context: throwing });
      const entries = await consoleDuring(async () => {
        expect((await server.handle(post({ query: "{ count }" }))).status).toBe(500);
      });
      expect(entries).toEqual([
        [
          "gratos-server: the logger failed.",
          down,
          "gratos-server: the context phase failed.",
          failure,
        ],
      ]);
    });

    it("leaves the answer of a request whose onResponse hook fails", async () => {
      const server = createServer({
        schema: basicSchema(),
        logger,
        plugins: [{ name: "throwing", onResponse: throwing }],
      });
      await consoleDuring(async () => {
        const { status, body } = await send(server, post({ query: "{ count }" }));
        expect(status).toBe(200);
        expect(body).toEqual({ data: { count: 1 } });
      });
    });

    it("answers a 500 after a failed startup", async () => {
      await consoleDuring(async () => {
        const server = createServer({
          schema: basicSchema(),
          logger,
          plugins: [{ name: "failing", onServer: () => Promise.reject(failure) }],
        });
        expect((await server.handle(post({ query: "{ count }" }))).status).toBe(500);
      });
    });

    it("lets a drain that warns finish", async () => {
      const hold = gate();
      const server = createServer({
        schema: basicSchema({ Mutation: { bump: () => hold.promise.then(() => 1) } }),
        logger,
      });
      const entries = await consoleDuring(async (soFar) => {
        const bumped = server.handle(post({ query: "mutation { bump }" }));
        await flush();
        const drained = server.control.drain({ warnAfterMs: 1 });
        try {
          await waitFor(() => soFar.length > 1, "two warnings");
        } finally {
          hold.resolve();
        }
        await drained;
        expect((await bumped).status).toBe(200);
      });
      expect(entries[0]?.slice(0, 2)).toEqual(["gratos-server: the logger failed.", down]);
    });
  });
});

describe("hook lists", () => {
  it("are built once at startup (a hook added later is never called)", async () => {
    const late = vi.fn(() => undefined);
    const plugin: Plugin = {};
    const server = createServer({ schema: basicSchema(), plugins: [plugin] });
    Object.assign(plugin, { onResult: late });
    await gql(server, "{ count }");
    expect(late).not.toHaveBeenCalled();
  });
});
