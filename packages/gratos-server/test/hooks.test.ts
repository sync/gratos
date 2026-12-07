// The hook contract (docs/plan.html M4a, "Contract types"): a test for each hook.
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter, EventEmitterAsyncResource } from "node:events";

import { GraphQLError, legacyExecuteIncrementally, specifiedRules } from "graphql";
import type {
  ExecutionResult,
  GraphQLResolveInfo,
  GraphQLSchema,
  OperationDefinitionNode,
  ValidationRule,
} from "graphql";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  createServer,
  gqlError,
  incremental,
  NoIncrementalMutationsRule,
  signalOf,
} from "../src/index.ts";
import type { Executor, Phase, Plugin, Server } from "../src/index.ts";
import { flush, gate, gql, post, send, URL_, waitFor } from "./support/http.ts";
import type { Sent } from "./support/http.ts";
import { basicSchema, makeSchema } from "./support/schema.ts";
import { readUntil } from "./support/stream.ts";

const silent = { warn: () => {}, error: () => {} };
const answer42: Executor = () => ({ data: { count: 42 } });
const delegate: Executor = (next) => next();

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

/** A rule that reports nothing. */
const extraRule: ValidationRule = () => ({});

describe("onReady", () => {
  it("runs once at startup, after every onServer hook, on the schema startup leaves", () => {
    const calls: Array<string> = [];
    const seen: Array<{ schema: GraphQLSchema; rules: ReadonlyArray<ValidationRule> }> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          validationRules: [extraRule],
          onReady: ({ schema, validationRules }) => {
            calls.push("onReady");
            seen.push({ schema, rules: validationRules });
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
    expect(seen[0]?.schema).toBe(server.control.schema());
    expect(seen[0]?.schema.getDirective("defer")).toBeDefined();
    expect(seen[0]?.rules).toEqual([...specifiedRules, extraRule, NoIncrementalMutationsRule]);
  });

  it("gets graphql's specified rules on a schema without @defer or @stream", () => {
    const rules: Array<ReadonlyArray<ValidationRule>> = [];
    createServer({
      schema: basicSchema(),
      plugins: [
        {
          onReady: ({ validationRules }) => {
            rules.push(validationRules);
            return undefined;
          },
        },
      ],
    });
    expect(rules).toEqual([specifiedRules]);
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
    const checked: Array<GraphQLSchema> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onReady: ({ schema }) => {
            checked.push(schema);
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
    expect(checked.at(-1)).toBe(next);
    expect(server.control.schema()).toBe(current);
    expect(server.control.generation()).toBe(0);
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    refuse = false;
    server.control.replaceSchema(next);
    expect(server.control.generation()).toBe(1);
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 2 } });
    expect(checked).toHaveLength(3);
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

  it("a thrown GraphQLError keeps its extensions", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onParams: () => Promise.reject(new GraphQLError("nope", { extensions: { code: "X" } })),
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
    const context = vi.fn((_request: Request, input: { operation: OperationDefinitionNode }) => ({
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
    expect(operation.name.value).toBe("B");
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

  it("a thrown GraphQLError (from the factory or onContext) answers with it", async () => {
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
  it("gets { operation, document, operationName } and the ExecutionArgs", async () => {
    const onExecute = vi.fn();
    const ctx = { id: 1 };
    const server = createServer({
      schema: basicSchema(),
      context: () => ctx,
      rootValue: { root: true },
      plugins: [{ onExecute }],
    });
    const request = post({
      query: "query A($v: Int!) { n(value: $v) } query B { count }",
      operationName: "A",
      variables: { v: 3 },
    });
    await server.handle(request);
    const [input, args] = onExecute.mock.calls[0]!;
    expect(input.operation.name.value).toBe("A");
    expect(input.operationName).toBe("A");
    expect(input.document.definitions).toHaveLength(2);
    expect(input.request).toBe(request);
    expect(typeof input.operationKey).toBe("object");
    expect(args.schema).toBe(server.control.schema());
    expect(args.document).toBe(input.document);
    expect(args.operationName).toBe("A");
    expect(args.variableValues).toEqual({ v: 3 });
    expect(args.contextValue).toBe(ctx);
    expect(args.rootValue).toEqual({ root: true });
  });

  it("every hook runs in list order; the first executor returned wins", async () => {
    const calls: Array<string> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        { onExecute: () => void calls.push("first") },
        {
          onExecute: () => {
            calls.push("second");
            return answer42;
          },
        },
        {
          onExecute: () => {
            calls.push("third");
            return () => ({ data: { count: 3 } });
          },
        },
      ],
    });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 42 } });
    expect(calls).toEqual(["first", "second", "third"]);
  });

  it("a refusal listed after a claim refuses, and no executor runs", async () => {
    const executor = vi.fn(answer42);
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        { onExecute: () => executor },
        {
          onExecute: () => {
            throw gqlError("refused", 403);
          },
        },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(403);
    expect(executor).not.toHaveBeenCalled();
  });

  it("next runs the next claim in list order, else the default executor", async () => {
    const chained = createServer({
      schema: basicSchema(),
      plugins: [{ onExecute: () => delegate }, { onExecute: () => answer42 }],
    });
    expect((await gql(chained, "{ count }")).body).toEqual({ data: { count: 42 } });
    const alone = createServer({ schema: basicSchema(), plugins: [{ onExecute: () => delegate }] });
    expect((await gql(alone, "{ count }")).body).toEqual({ data: { count: 1 } });
  });

  it("the default executor runs when no hook claims the operation", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onExecute: () => undefined }],
    });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
  });

  it("a thrown GraphQLError refuses the operation with its status (else 400)", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: ({ operation }) => {
            if (operation.operation === "mutation") {
              throw new GraphQLError("no mutations");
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

/** What a recording execution wrapper sets: the request it runs for. */
interface Current {
  request?: Request | undefined;
}

/** A wrapper that records the request it runs for, and its enter/exit order. */
const recording = (name: string, log: Array<string>, current: Current): Plugin => ({
  wrapExecution: (request, run) => {
    const previous = current.request;
    current.request = request;
    log.push(`${name} enter`);
    try {
      return run();
    } finally {
      log.push(`${name} exit`);
      current.request = previous;
    }
  },
});

/**
 * A server whose resolvers record whether they ran in their own request's store (the context
 * is the Request), and whose executor calls `next()` synchronously, inside the executor call,
 * from a listener `emitterOf` gives (an EventEmitterAsyncResource calls its listeners in the
 * async context it was created in, not the caller's).
 */
const nextFromEmitter = (emitterOf: () => EventEmitterAsyncResource) => {
  const storage = new AsyncLocalStorage<Request>();
  const seen: Array<boolean> = [];
  const server = createServer({
    schema: basicSchema({
      Query: {
        count: (_source, _args, request: unknown) => {
          seen.push(storage.getStore() === request);
          return 1;
        },
      },
    }),
    context: (request) => request,
    plugins: [
      {
        onExecute: () => (next) => {
          const emitter = emitterOf();
          let result: ReturnType<typeof next> | undefined;
          emitter.once("go", () => {
            result = next();
          });
          emitter.emit("go");
          return result ?? { errors: [new GraphQLError("no result")] };
        },
      },
      { wrapExecution: (request, run) => storage.run(request, run) },
    ],
  });
  return { server, seen };
};

describe("wrapExecution", () => {
  it("wraps the executor call, nesting in list order, with the resolver's own context", async () => {
    const log: Array<string> = [];
    const current: Current = {};
    const ctx = { app: true };
    let seen: [Request | undefined, unknown] | undefined;
    const server = createServer({
      schema: basicSchema({
        Query: {
          count: (_source, _args, context) => {
            seen = [current.request, context];
            return 1;
          },
        },
      }),
      context: () => ctx,
      plugins: [recording("a", log, current), recording("b", log, current)],
    });
    const request = post({ query: "{ count }" });
    expect((await send(server, request)).body).toEqual({ data: { count: 1 } });
    expect(seen).toEqual([request, ctx]);
    expect(log).toEqual(["a enter", "b enter", "b exit", "a exit"]);
  });

  it("behaves identically with 0, 1, or 2+ wrapExecution hooks", async () => {
    for (const names of [[], ["a"], ["a", "b", "c"]]) {
      const log: Array<string> = [];
      const current: Current = {};
      const seen: Array<Request | undefined> = [];
      const server = createServer({
        schema: basicSchema({
          Query: {
            count: () => {
              seen.push(current.request);
              return 1;
            },
          },
        }),
        plugins: names.map((name) => recording(name, log, current)),
      });
      const request = post({ query: "{ count }" });
      expect((await send(server, request)).body).toEqual({ data: { count: 1 } });
      expect(seen).toEqual([names.length === 0 ? undefined : request]);
      expect(log).toEqual([
        ...names.map((name) => `${name} enter`),
        ...names.toReversed().map((name) => `${name} exit`),
      ]);
    }
  });

  it("wraps each subscription event's execution", async () => {
    const log: Array<string> = [];
    const current: Current = {};
    const seen: Array<Request | undefined> = [];
    const schema = basicSchema({}, "type Subscription { tick: Int }");
    const tick = schema.getSubscriptionType()?.getFields()["tick"];
    if (tick === undefined) {
      throw new Error("no tick");
    }
    tick.subscribe = async function* () {
      yield 1;
      yield 2;
    };
    tick.resolve = (payload: number) => {
      seen.push(current.request);
      return payload;
    };
    const server = createServer({ schema, plugins: [recording("a", log, current)] });
    const request = post({ query: "subscription { tick }" }, { accept: "text/event-stream" });
    const response = await server.handle(request);
    expect(await response.text()).toContain('"tick":2');
    expect(seen).toEqual([request, request]);
  });

  it("carries an AsyncLocalStorage store into deferred work, and wraps each deferred pull", async () => {
    const storage = new AsyncLocalStorage<Request>();
    let entries = 0;
    let seen: Request | undefined;
    const server = createServer({
      schema: basicSchema({
        Query: {
          count: () => {
            seen = storage.getStore();
            return 1;
          },
        },
      }),
      plugins: [
        incremental(),
        {
          wrapExecution: (request, run) => {
            entries += 1;
            return storage.run(request, run);
          },
        },
      ],
    });
    // Every root field is deferred: graphql-js runs it after the executor call has returned.
    const request = post({ query: "{ ... @defer { count } }" }, { accept: "multipart/mixed" });
    const response = await server.handle(request);
    expect(await response.text()).toContain('"count":1');
    expect(seen).toBe(request);
    // The executor call, then each pull of the subsequent payloads.
    expect(entries).toBeGreaterThan(1);
  });

  it("enters the wrappers again when an executor calls next() from outside the request", async () => {
    const storage = new AsyncLocalStorage<Request>();
    // An EventEmitter calls its listeners in the emitter's context, not the listener's.
    const emitter = new EventEmitter();
    const listening = gate();
    let seen: Request | undefined;
    let resolved = false;
    const server = createServer({
      schema: basicSchema({
        Query: {
          count: () => {
            resolved = true;
            seen = storage.getStore();
            return 1;
          },
        },
      }),
      plugins: [
        {
          onExecute: () => (next) =>
            new Promise((resolve) => {
              emitter.once("go", () => {
                resolve(next());
              });
              listening.resolve();
            }),
        },
        { wrapExecution: (request, run) => storage.run(request, run) },
      ],
    });
    const request = post({ query: "{ count }" });
    const sending = send(server, request);
    await listening.promise;
    expect(storage.getStore()).toBeUndefined();
    emitter.emit("go");
    expect((await sending).body).toEqual({ data: { count: 1 } });
    expect(resolved).toBe(true);
    expect(seen).toBe(request);
  });

  it("enters the wrappers again, nested, when an executor calls next() inside the executor call", async () => {
    const log: Array<string> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onExecute: () => delegate }, recording("a", log, {})],
    });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    expect(log).toEqual(["a enter", "a enter", "a exit", "a exit"]);
  });

  it("runs a next() made from another request's context in its own request's wrappers", async () => {
    let first: EventEmitterAsyncResource | undefined;
    // Created in the first request's executor call (inside its wrappers, in its store): the
    // second request's executor calls next() from a listener it calls in that store.
    const { server, seen } = nextFromEmitter(
      () => (first ??= new EventEmitterAsyncResource({ name: "first request" })),
    );
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    expect(seen).toEqual([true, true]);
  });

  it("runs a next() made from an emitter created outside any request in the wrappers", async () => {
    const emitter = new EventEmitterAsyncResource({ name: "outside" });
    const { server, seen } = nextFromEmitter(() => emitter);
    expect((await gql(server, "{ count }")).body).toEqual({ data: { count: 1 } });
    expect(seen).toEqual([true]);
  });

  it("wraps a subscription source's pulls and its cleanup", async () => {
    const storage = new AsyncLocalStorage<Request>();
    const seen: Array<string> = [];
    const schema = basicSchema({}, "type Subscription { tick: Int }");
    const tick = schema.getSubscriptionType()?.getFields()["tick"];
    if (tick === undefined) {
      throw new Error("no tick");
    }
    const request = post({ query: "subscription { tick }" }, { accept: "text/event-stream" });
    const where = (): string => (storage.getStore() === request ? "in" : "out");
    let pulls = 0;
    tick.subscribe = () => ({
      [Symbol.asyncIterator]: () => {
        seen.push(`iterator ${where()}`);
        return {
          next: () => {
            seen.push(`next ${where()}`);
            pulls += 1;
            // One event, then a pull that only the close settles (an idle source).
            return pulls === 1
              ? Promise.resolve({ done: false, value: 1 })
              : new Promise<IteratorResult<number>>(() => {});
          },
          return: () => {
            seen.push(`return ${where()}`);
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    });
    tick.resolve = (payload: number) => payload;
    const server = createServer({
      schema,
      plugins: [{ wrapExecution: (req, run) => storage.run(req, run) }],
    });
    const response = await server.handle(request);
    const { reader } = await readUntil(response.body ?? new ReadableStream(), (text) =>
      text.includes('"tick":1'),
    );
    // A second read, pending on the idle pull, which the cancel interrupts.
    const pending = reader.read();
    while (pulls < 2) {
      await flush();
    }
    await reader.cancel();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(seen).toEqual(["iterator in", "next in", "next in", "return in"]);
  });
});

/** A server with a @stream source, and what its source's `return()` saw. */
interface StreamServer {
  readonly server: Server;
  readonly seen: Array<string>;
  readonly pulls: () => number;
}

/**
 * A server whose `items` field is a @stream source: one item, then an idle pull that only the
 * cleanup settles. Its `return()` records whether the request's wrapper store is in effect.
 * The executor is the default one, with the core's abort signal; with `outsideStore` it runs
 * outside the wrappers' store, so nothing it starts carries the store.
 */
const streamServer = (request: Request, outsideStore = false): StreamServer => {
  const storage = new AsyncLocalStorage<Request>();
  const seen: Array<string> = [];
  const where = (): string => (storage.getStore() === request ? "in" : "out");
  let pulls = 0;
  const server = createServer({
    schema: makeSchema("type Query { items: [Int] }", {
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
                seen.push(`return ${where()}`);
                release.resolve({ done: true, value: undefined });
                return Promise.resolve({ done: true, value: undefined });
              },
            }),
          };
        },
      },
    }),
    plugins: [
      ...(outsideStore
        ? [
            {
              onExecute: (_input, args) => () =>
                storage.exit(() => legacyExecuteIncrementally(args)),
            } satisfies Plugin,
          ]
        : []),
      incremental(),
      { wrapExecution: (req, run) => storage.run(req, run) },
    ],
    logger: silent,
  });
  return { server, seen, pulls: () => pulls };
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

describe("wrapExecution of a @stream source's cleanup", () => {
  it("closes a cancelled @stream's source inside the request's wrappers", async () => {
    // The executor runs without the abort signal (graphql-js would close the source from its
    // abort listener, outside the wrappers): only the core's close of the results reaches it.
    const storage = new AsyncLocalStorage<Request>();
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed" },
    );
    const seen: Array<string> = [];
    const where = (): string => (storage.getStore() === request ? "in" : "out");
    let pulls = 0;
    const server = createServer({
      schema: makeSchema("type Query { items: [Int] }", {
        Query: {
          // One item, then an idle pull that only the cleanup settles.
          items: () => {
            const release = Promise.withResolvers<IteratorResult<number>>();
            return {
              [Symbol.asyncIterator]: () => ({
                next: () => {
                  pulls += 1;
                  return pulls === 1 ? Promise.resolve({ done: false, value: 1 }) : release.promise;
                },
                return: () => {
                  seen.push(`return ${where()}`);
                  release.resolve({ done: true, value: undefined });
                  return Promise.resolve({ done: true, value: undefined });
                },
              }),
            };
          },
        },
      }),
      plugins: [
        {
          onExecute: (_input, args) => () =>
            legacyExecuteIncrementally({ ...args, abortSignal: undefined }),
        },
        incremental(),
        { wrapExecution: (req, run) => storage.run(req, run) },
      ],
    });
    const response = await server.handle(request);
    const { reader } = await readUntil(response.body ?? new ReadableStream(), (text) =>
      text.includes('"hasNext":true'),
    );
    // A second read, pending on the idle pull, which the cancel ends.
    const pending = reader.read();
    while (pulls < 2) {
      await flush();
    }
    await reader.cancel();
    await pending;
    await returnCalled(seen);
    expect(seen).toEqual(["return in"]);
  });

  it("closes a @stream source inside the wrappers on a body cancel, with the abort signal", async () => {
    // graphql-js closes the source from its own listener on the core signal: the core aborts
    // that signal inside the request's wrappers.
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed" },
    );
    const { server, seen, pulls } = streamServer(request);
    const { reader, pending } = await readToIdlePull(await server.handle(request), pulls);
    await reader.cancel();
    await pending;
    await returnCalled(seen);
    expect(seen).toEqual(["return in"]);
  });

  it("closes a @stream source inside the wrappers when the request's signal aborts", async () => {
    const client = new AbortController();
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed", signal: client.signal },
    );
    const { server, seen, pulls } = streamServer(request);
    const { pending } = await readToIdlePull(await server.handle(request), pulls);
    client.abort();
    await pending;
    await returnCalled(seen);
    expect(seen).toEqual(["return in"]);
  });

  it("closes an unsent incremental result inside the wrappers (a 406)", async () => {
    // The executor runs outside the wrappers' store, so nothing it started carries the store:
    // only the core's own close, and its abort of the core signal, can enter the wrappers.
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "application/json" },
    );
    const { server, seen } = streamServer(request, true);
    const response = await server.handle(request);
    expect(response.status).toBe(406);
    await returnCalled(seen);
    expect(seen).toEqual(["return in"]);
  });
});

/**
 * A @stream server (see streamServer) whose wrapper throws once armed: by `arm()`, or, with
 * `armOnExecute`, once the executor has returned (only the core's later entries fail). Its
 * logger records errors, and throws on each one with `loggerThrows`.
 */
const throwingWrapperServer = (armOnExecute: boolean, withSignal = true, loggerThrows = false) => {
  let armed = false;
  let pulls = 0;
  const returned: Array<string> = [];
  const error = vi.fn((..._args: ReadonlyArray<unknown>): void => {
    if (loggerThrows) {
      throw new Error("logger failed");
    }
  });
  const server = createServer({
    schema: makeSchema("type Query { items: [Int] }", {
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
    }),
    plugins: [
      {
        // Without the signal only the core's own close of the results reaches the source.
        onExecute: (_input, args) => (next) => {
          const result = withSignal
            ? next()
            : legacyExecuteIncrementally({ ...args, abortSignal: undefined });
          armed ||= armOnExecute;
          return result;
        },
      },
      incremental(),
      {
        wrapExecution: (_request, run) => {
          if (armed) {
            throw new Error("wrapper failed");
          }
          return run();
        },
      },
    ],
    logger: { warn: () => {}, error },
  });
  const arm = (): void => {
    armed = true;
  };
  return { server, returned, error, arm, pulls: () => pulls };
};

/**
 * A subscription server over one source: each pull waits until `info.getAbortSignal()` aborts,
 * then rejects; `return()` is recorded. Its wrapper throws, before or after calling `run`, on
 * every entry once `arm()` has been called (or once the source's first pull has started, with
 * `armOnPull`): only the core's later entries fail.
 */
const throwingSubscriptionServer = (when: "before" | "after", armOnPull = false) => {
  const probe = { pulls: 0, returns: 0, armed: false };
  const schema = makeSchema(
    `
      type Query { hello: String }
      type Subscription { held: Int }
    `,
    { Subscription: { held: (payload: number) => payload } },
  );
  Object.assign(schema.getSubscriptionType()?.getFields()["held"] ?? {}, {
    subscribe: (_root: unknown, _args: unknown, _ctx: unknown, info: GraphQLResolveInfo) => ({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          probe.pulls += 1;
          probe.armed ||= armOnPull;
          return new Promise<never>((_resolve, reject) => {
            info.getAbortSignal()?.addEventListener(
              "abort",
              () => {
                reject(new Error("pull aborted"));
              },
              { once: true },
            );
          });
        },
        return: () => {
          probe.returns += 1;
          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    }),
  });
  const error = vi.fn();
  const server = createServer({
    schema,
    logger: { warn: () => {}, error },
    plugins: [
      {
        wrapExecution: (_request, run) => {
          if (probe.armed && when === "before") {
            throw new Error("wrapper failed");
          }
          const result = run();
          if (probe.armed && when === "after") {
            throw new Error("wrapper failed");
          }
          return result;
        },
      },
    ],
  });
  const arm = (): void => {
    probe.armed = true;
  };
  return { server, probe, error, arm };
};

describe("a wrapper that throws on the core's own entries", () => {
  it("still aborts the core signal and closes an unsent result (a 406)", async () => {
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "application/json" },
    );
    const { server, returned, error } = throwingWrapperServer(true);
    const response = await server.handle(request);
    expect(response.status).toBe(406);
    expect(signalOf(request)?.aborted).toBe(true);
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
    expect(error).toHaveBeenCalledWith(
      "gratos-server: a wrapExecution wrapper failed on an abort.",
      expect.any(Error),
    );
  });

  it("still closes an unsent result directly when the executor ignores the signal", async () => {
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "application/json" },
    );
    const { server, returned, error } = throwingWrapperServer(true, false);
    const response = await server.handle(request);
    expect(response.status).toBe(406);
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
    expect(error).toHaveBeenCalledWith(
      "gratos-server: a wrapExecution wrapper failed on a close.",
      expect.any(Error),
    );
  });

  it("still aborts the core signal and releases the source when a stream's body is cancelled", async () => {
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed" },
    );
    const { server, returned, error, arm, pulls } = throwingWrapperServer(false);
    const { reader, pending } = await readToIdlePull(await server.handle(request), pulls);
    arm();
    await expect(reader.cancel()).resolves.toBeUndefined();
    await pending;
    expect(signalOf(request)?.aborted).toBe(true);
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
    expect(error).toHaveBeenCalledWith(
      "gratos-server: a wrapExecution wrapper failed on an abort.",
      expect.any(Error),
    );
  });

  it("still aborts the core signal and releases the source when the logger throws too", async () => {
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed" },
    );
    const { server, returned, error, arm, pulls } = throwingWrapperServer(false, true, true);
    const { reader, pending } = await readToIdlePull(await server.handle(request), pulls);
    arm();
    await expect(reader.cancel()).resolves.toBeUndefined();
    await pending;
    expect(signalOf(request)?.aborted).toBe(true);
    await returnCalled(returned);
    expect(returned).toEqual(["return"]);
    expect(error).toHaveBeenCalledWith(
      "gratos-server: a wrapExecution wrapper failed on an abort.",
      expect.any(Error),
    );
  });

  it("observes a pull that a wrapper started before it threw", async () => {
    const unhandled: Array<unknown> = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", onUnhandled);
    });
    let entries = 0;
    const server = createServer({
      schema: makeSchema("type Query { items: [Int] }"),
      logger: silent,
      plugins: [
        {
          // Incremental results whose pull waits on the core signal, and rejects once it aborts.
          onExecute: (_input, args) => () => {
            const { abortSignal } = args;
            const subsequentResults = (async function* () {
              await new Promise<never>((_resolve, reject) => {
                abortSignal?.addEventListener(
                  "abort",
                  () => {
                    reject(new Error("pull aborted"));
                  },
                  { once: true },
                );
              });
              // Never reached: the pull rejects.
              yield* [];
            })();
            return { initialResult: { data: { items: [] }, hasNext: true }, subsequentResults };
          },
        },
        {
          // The second entry is the first pull: it starts the pull, then fails.
          wrapExecution: (_request, run) => {
            entries += 1;
            const result = run();
            if (entries === 2) {
              throw new Error("wrapper failed");
            }
            return result;
          },
        },
      ],
    });
    const response = await server.handle(
      post({ query: "{ items }" }, { accept: "multipart/mixed" }),
    );
    // The wrapper's error is the stream's last payload.
    expect(await response.text()).toContain('"message":"wrapper failed"');
    await flush();
    await flush();
    expect(unhandled).toEqual([]);
  });

  it("still closes a subscription's source when a wrapper throws before its close runs", async () => {
    const { server, probe, error, arm } = throwingSubscriptionServer("before");
    const response = await server.handle(
      post({ query: "subscription { held }" }, { accept: "text/event-stream" }),
    );
    const reader = (response.body ?? new ReadableStream()).getReader();
    const pending = reader.read().catch(() => undefined);
    await waitFor(() => probe.pulls === 1, "the source's first pull");
    arm();
    await reader.cancel();
    await pending;
    await waitFor(() => probe.returns === 1, "the source's return() call");
    expect(error).toHaveBeenCalledWith(
      "gratos-server: a wrapExecution wrapper failed on a close.",
      expect.any(Error),
    );
  });

  it("observes a subscription pull that a wrapper started before it threw", async () => {
    const unhandled: Array<unknown> = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", onUnhandled);
    });
    // The entry around the first pull starts it, then fails, and so does every later entry.
    const { server, probe } = throwingSubscriptionServer("after", true);
    const response = await server.handle(
      post({ query: "subscription { held }" }, { accept: "text/event-stream" }),
    );
    // The wrapper's error is the stream's last payload; the pull rejects once the source stops.
    expect(await response.text()).toContain('"message":"wrapper failed"');
    expect(probe.pulls).toBe(1);
    await flush();
    await flush();
    expect(unhandled).toEqual([]);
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
  it("runs the core signal's listeners inside the wrappers when the body is cancelled", async () => {
    const storage = new AsyncLocalStorage<Request>();
    const request = post({ query: "{ count }" });
    const seen: Array<string> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          wrapExecution: (wrapped, run) => storage.run(wrapped, run),
          onResponse: (_response, req) => {
            // A plugin listening on the core signal (as effect() does) sees its request's store.
            signalOf(req)?.addEventListener("abort", () => {
              seen.push(storage.getStore() === req ? "abort in" : "abort out");
            });
          },
        },
      ],
    });
    const response = await server.handle(request);
    await response.body?.cancel();
    await flush();
    expect(seen).toEqual(["abort in"]);
  });

  it("aborts the core signal even when a wrapper throws on a client abort, and logs it", async () => {
    const client = new AbortController();
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const error = vi.fn();
    let armed = false;
    const server = createServer({
      schema: basicSchema(),
      logger: { warn: () => {}, error },
      plugins: [
        {
          wrapExecution: (_wrapped, run) => {
            if (armed) {
              throw new Error("wrapper failed");
            }
            return run();
          },
        },
      ],
    });
    const response = await server.handle(request);
    armed = true;
    client.abort();
    expect(signalOf(request)?.aborted).toBe(true);
    expect(error).toHaveBeenCalledWith(
      "gratos-server: a wrapExecution wrapper failed on a client abort.",
      expect.any(Error),
    );
    await response.body?.cancel();
  });
});

describe("onResult", () => {
  it("gets each payload with the context and can replace it", async () => {
    const ctx = { id: 7 };
    const seen: Array<[ExecutionResult, unknown]> = [];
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

  it("an executor that throws becomes a 500 result that onResult sees", async () => {
    const onResult = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: () => () => {
            throw new Error("executor bug");
          },
        },
        { onResult },
      ],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(500);
    expect(onResult.mock.calls[0]?.[0].errors[0].originalError.message).toBe("executor bug");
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

describe("hideSuggestions", () => {
  it("is off by default and on when a plugin asks for it", async () => {
    const plain = createServer({ schema: basicSchema() });
    const hidden = createServer({ schema: basicSchema(), plugins: [{ hideSuggestions: true }] });
    const query = "{ hell }";
    expect((await gql(plain, query)).error?.message).toMatch(/Did you mean/);
    expect((await gql(hidden, query)).error?.message).not.toMatch(/Did you mean/);
  });
});
