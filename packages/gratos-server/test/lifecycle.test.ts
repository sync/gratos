// Signals, mutations and the drain (docs/plan.html M4a, and the appendix's M4a notes): the core's
// per-request AbortController, signalOf/startOf/mutationOf, the one synchronous gate step before
// the execution, control.drain({ warnAfterMs }), 503 SERVER_DRAINING, and aborts.
import { getEventListeners } from "node:events";

import type { GraphQLResolveInfo } from "graphql";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { abortKindOfSignal } from "../src/core/abortReason.ts";
import {
  CLIENT_CLOSED_REQUEST,
  gqlError,
  createServer,
  incremental,
  mutationOf,
  readOnly,
  reportErrors,
  signalOf,
  startOf,
} from "../src/index.ts";
import type { ExecuteInput, Plugin } from "../src/index.ts";
import { collectGarbage } from "./support/gc.ts";
import { flush, gate, gql, post, send, sleep, waitFor } from "./support/http.ts";
import { basicSchema, makeSchema } from "./support/schema.ts";

const silent = { warn: () => {}, error: () => {} };

afterEach(() => {
  vi.useRealTimers();
});

describe("signalOf, startOf", () => {
  it("are recorded at handle() entry, before any onRequest plugin, keyed by the uncloned Request", async () => {
    let seen: { signal: AbortSignal | undefined; start: number | undefined } | undefined;
    const before = performance.now();
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onRequest: (request) => {
            seen = { signal: signalOf(request), start: startOf(request) };
          },
        },
      ],
    });
    const request = post({ query: "{ count }" });
    await server.handle(request);
    expect(seen?.signal).toBe(signalOf(request));
    expect(seen?.signal?.aborted).toBe(false);
    expect(seen?.start).toBeGreaterThanOrEqual(before);
    expect(seen?.start).toBeLessThanOrEqual(performance.now());
    expect(signalOf(post({}))).toBeUndefined();
  });

  it("the core signal is linked to Request.signal, which stays read-only", async () => {
    const client = new AbortController();
    const hold = gate();
    const server = createServer({
      schema: basicSchema(),
      context: () => hold.promise.then(() => ({})),
    });
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    const signal = signalOf(request);
    expect(signal).not.toBe(request.signal);
    expect(signal?.aborted).toBe(false);
    client.abort(new Error("gone"));
    expect(signal?.aborted).toBe(true);
    hold.resolve();
    expect((await pending).status).toBe(CLIENT_CLOSED_REQUEST);
  });

  it("an already-aborted Request gives an aborted core signal", async () => {
    const client = new AbortController();
    client.abort();
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const response = await server.handle(request);
    expect(signalOf(request)?.aborted).toBe(true);
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
  });

  it("cancelling the response body aborts the core signal", async () => {
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" });
    const response = await server.handle(request);
    expect(signalOf(request)?.aborted).toBe(false);
    await response.body?.cancel();
    expect(signalOf(request)?.aborted).toBe(true);
  });

  it("is passed to query execution and never to mutations", async () => {
    const signals: Record<string, AbortSignal | undefined> = {};
    const capture: Plugin = {
      onExecute: ({ operation }: ExecuteInput, args) =>
        void (signals[`args:${operation.operation}`] = args.abortSignal ?? undefined),
    };
    const server = createServer({
      schema: basicSchema({
        Query: {
          count: (_s, _a, _c, info: GraphQLResolveInfo) => {
            signals["info:query"] = info.getAbortSignal();
            return 1;
          },
        },
        Mutation: {
          bump: (_s, _a, _c, info: GraphQLResolveInfo) => {
            signals["info:mutation"] = info.getAbortSignal();
            return 1;
          },
        },
      }),
      plugins: [capture],
    });
    const query = post({ query: "{ count }" });
    await server.handle(query);
    await server.handle(post({ query: "mutation { bump }" }));
    expect(signals["args:query"]).toBe(signalOf(query));
    // graphql-js derives the resolvers' signal from the one it is given.
    expect(signals["info:query"]).toBeInstanceOf(AbortSignal);
    expect(signals["args:mutation"]).toBeUndefined();
  });
});

describe("mutationOf", () => {
  it("is undefined for queries", async () => {
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" });
    await server.handle(request);
    expect(mutationOf(request)).toBeUndefined();
  });

  it("is published once the operation is known, before context; started is true before a resolver's work goes on", async () => {
    const events: Array<string> = [];
    let state: ReturnType<typeof mutationOf>;
    const server = createServer({
      schema: basicSchema({
        Mutation: {
          bump: () => {
            events.push("resolver");
            return Promise.resolve().then(() => {
              events.push("resolved");
              return 1;
            });
          },
        },
      }),
      context: (request) => {
        state = mutationOf(request);
        void state?.started.then((started) => events.push(`started:${started}`));
        void state?.settled.then(() => events.push("settled"));
        return {};
      },
    });
    const sent = await gql(server, "mutation { bump }");
    expect(sent.body).toEqual({ data: { bump: 1 } });
    expect(await state?.started).toBe(true);
    await state?.settled;
    await flush();
    expect(events).toEqual(["resolver", "started:true", "resolved", "settled"]);
  });

  it("started resolves false on every path that never executes the mutation", async () => {
    const outcomes: Array<boolean | undefined> = [];
    const record = async (request: Request, server: ReturnType<typeof createServer>) => {
      await server.handle(request);
      outcomes.push(await mutationOf(request)?.started);
      await mutationOf(request)?.settled;
    };
    const failing = createServer({
      schema: basicSchema(),
      logger: silent,
      context: () => {
        throw new Error("no session");
      },
    });
    await record(post({ query: "mutation { bump }" }), failing);
    const refusing = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: () => {
            throw new (class extends Error {})("plain");
          },
        },
      ],
      logger: silent,
    });
    await record(post({ query: "mutation { bump }" }), refusing);
    const client = new AbortController();
    client.abort();
    await record(
      post({ query: "mutation { bump }" }, { signal: client.signal }),
      createServer({ schema: basicSchema() }),
    );
    const draining = createServer({ schema: basicSchema() });
    await draining.control.drain();
    await record(post({ query: "mutation { bump }" }), draining);
    expect(outcomes).toEqual([false, false, false, false]);
  });
});

describe("mutationOf(req).status", () => {
  it("is the status of the answer built from a settled mutation's result", async () => {
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "mutation { bump }" });
    const seen: Array<number | undefined> = [mutationOf(request)?.status()];
    const response = await server.handle(request);
    expect(response.status).toBe(200);
    seen.push(mutationOf(request)?.status());
    expect(seen).toEqual([undefined, 200]);
  });

  it("is a 500 when building the answer failed (a throwing result hook)", async () => {
    let status: number | undefined;
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onResult: () => {
            throw new Error("hook failed");
          },
        },
        {
          onResponse: (_response, request) => {
            status = mutationOf(request)?.status();
          },
        },
      ],
      logger: silent,
    });
    const response = await server.handle(post({ query: "mutation { bump }" }));
    expect(response.status).toBe(500);
    expect(status).toBe(500);
  });

  it("stays undefined for a mutation that never started", async () => {
    const server = createServer({ schema: basicSchema() });
    await server.control.drain();
    const request = post({ query: "mutation { bump }" });
    expect((await server.handle(request)).status).toBe(503);
    expect(mutationOf(request)?.status()).toBeUndefined();
  });
});

describe("no late start", () => {
  it("a client that leaves during the context phase never starts the mutation (499, onResponse runs)", async () => {
    const hold = gate();
    const bump = vi.fn(() => 1);
    const onResponse = vi.fn();
    const onResult = vi.fn();
    const server = createServer({
      schema: basicSchema({ Mutation: { bump } }),
      context: () => hold.promise.then(() => ({})),
      plugins: [{ onResult, onResponse }],
    });
    const client = new AbortController();
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    client.abort();
    hold.resolve();
    const response = await pending;
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(response.body).toBeNull();
    expect(bump).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
    expect(onResponse).toHaveBeenCalledTimes(1);
    expect(await mutationOf(request)?.started).toBe(false);
  });

  it("applies to queries too", async () => {
    const hold = gate();
    const resolver = vi.fn(() => 1);
    const server = createServer({
      schema: basicSchema({ Query: { count: resolver } }),
      context: () => hold.promise.then(() => ({})),
    });
    const client = new AbortController();
    const pending = server.handle(post({ query: "{ count }" }, { signal: client.signal }));
    await flush();
    client.abort();
    hold.resolve();
    expect((await pending).status).toBe(CLIENT_CLOSED_REQUEST);
    expect(resolver).not.toHaveBeenCalled();
  });
});

describe("aborted execution", () => {
  it("AbortedGraphQLExecutionError is caught, not reported, and the terminal path still runs", async () => {
    const started = gate();
    const cleanup = vi.fn();
    const onResult = vi.fn();
    const onResponse = vi.fn();
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: (_s, _a, _c, info: GraphQLResolveInfo) =>
            new Promise((_resolve, reject) => {
              started.resolve();
              info.getAbortSignal()?.addEventListener("abort", () => {
                cleanup();
                reject(new Error("aborted"));
              });
            }),
        },
      }),
      plugins: [{ onResult, onResponse }],
    });
    const client = new AbortController();
    const pending = server.handle(post({ query: "{ hello }" }, { signal: client.signal }));
    await started.promise;
    client.abort();
    const response = await pending;
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(response.body).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onResult).not.toHaveBeenCalled();
    expect(onResponse).toHaveBeenCalledTimes(1);
  });

  it("the client's abort still reaches a waiting resolver after a garbage collection, with only handle() holding the Request", async () => {
    // A Request follows the signal it was built with only while it is reachable (undici forwards
    // the abort through a WeakRef to the Request's own controller); here nothing but handle()
    // holds it, so the core must keep it alive until the call returns.
    const started = gate();
    const cleanup = vi.fn();
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: (_s, _a, _c, info: GraphQLResolveInfo) =>
            new Promise((_resolve, reject) => {
              started.resolve();
              info.getAbortSignal()?.addEventListener("abort", () => {
                cleanup();
                reject(new Error("aborted"));
              });
            }),
        },
      }),
    });
    const client = new AbortController();
    const pending = server.handle(post({ query: "{ hello }" }, { signal: client.signal }));
    await started.promise;
    await collectGarbage();
    client.abort();
    const response = await Promise.race([pending, sleep(2000).then(() => undefined)]);
    expect(response?.status, "the abort never reached the resolver").toBe(CLIENT_CLOSED_REQUEST);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("a handle() call that never returns stops holding its Request once the client left", async () => {
    // The core holds the Request only to forward the client's abort: once that has arrived, a
    // mutation that never settles (it gets no signal, and handle() waits for its result) does not
    // pin the Request for good.
    const started = gate();
    const server = createServer({
      schema: basicSchema({
        Mutation: {
          bump: () => {
            started.resolve();
            return new Promise(() => {});
          },
        },
      }),
    });
    const client = new AbortController();
    let collected = false;
    const registry = new FinalizationRegistry(() => {
      collected = true;
    });
    // Built in its own function, so this test keeps no reference to the Request.
    const send = (): void => {
      const request = post({ query: "mutation { bump }" }, { signal: client.signal });
      registry.register(request, undefined);
      void server.handle(request);
    };
    send();
    await started.promise;
    client.abort();
    for (let attempt = 0; attempt < 20 && !collected; attempt += 1) {
      await collectGarbage();
      await sleep(5);
    }
    expect(collected, "the Request is still held after the client left").toBe(true);
  });

  it("a plugin that keeps signalOf(req) after the response does not keep the Request", async () => {
    const kept: Array<AbortSignal> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onResponse: (_response, request) => {
            const signal = signalOf(request);
            if (signal !== undefined) {
              kept.push(signal);
            }
          },
        },
      ],
    });
    let collected = false;
    const registry = new FinalizationRegistry(() => {
      collected = true;
    });
    // Built in its own function, so this test keeps no reference to the Request.
    const send = async (): Promise<void> => {
      const request = post({ query: "{ count }" }, { signal: new AbortController().signal });
      registry.register(request, undefined);
      const response = await server.handle(request);
      await response.text();
    };
    await send();
    expect(kept).toHaveLength(1);
    for (let attempt = 0; attempt < 20 && !collected; attempt += 1) {
      await collectGarbage();
      await sleep(5);
    }
    expect(collected, "the Request is still held through its core signal").toBe(true);
    expect(kept[0]?.aborted).toBe(false);
  });

  it("a query's single result is a 499, unprocessed, when the client left before it was encoded", async () => {
    const onResult = vi.fn();
    const onResponse = vi.fn();
    const client = new AbortController();
    const executed: Array<unknown> = [];
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        { onResult, onResponse },
        {
          // The operation has succeeded, synchronously, when the client leaves.
          wrapExecution: (_request, run) => {
            const result = run();
            if (executed.push(result) === 1) {
              client.abort();
            }
            return result;
          },
        },
      ],
    });
    const response = await server.handle(post({ query: "{ count }" }, { signal: client.signal }));
    expect(executed[0]).toEqual({ data: { count: 1 } });
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(response.body).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
    expect(onResponse).toHaveBeenCalledTimes(1);
  });

  it("a mutation keeps running after the client leaves and its result is still encoded", async () => {
    const hold = gate();
    const committed = vi.fn();
    let resolverSignal: AbortSignal | undefined;
    const server = createServer({
      schema: basicSchema({
        Mutation: {
          bump: async (_s, _a, _c, info: GraphQLResolveInfo) => {
            resolverSignal = info.getAbortSignal();
            await hold.promise;
            committed();
            return 1;
          },
        },
      }),
    });
    const client = new AbortController();
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    client.abort();
    expect(signalOf(request)?.aborted).toBe(true);
    // The resolvers' signal (graphql-js always provides one) is not linked to the client.
    expect(resolverSignal?.aborted).toBe(false);
    hold.resolve();
    const response = await pending;
    expect(committed).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });
});

describe("a started mutation that fails after the client left", () => {
  it("is processed and reported (not a 499)", async () => {
    const hold = gate();
    const log = vi.fn();
    const server = createServer({
      schema: basicSchema({
        Mutation: {
          bump: async () => {
            await hold.promise;
            throw new Error("write failed");
          },
        },
      }),
      logger: silent,
      plugins: [reportErrors(log)],
    });
    const client = new AbortController();
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    expect(await mutationOf(request)?.started).toBe(true);
    client.abort();
    hold.resolve();
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ errors: [{ message: "write failed" }] });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toMatchObject({ message: "write failed" });
  });
});

describe("a mutation that fails before dispatch after the client left", () => {
  it("never started, so it is a cancellation: 499 and nothing reported", async () => {
    const context = gate();
    const log = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      logger: silent,
      context: () => context.promise.then(() => ({})),
      plugins: [
        reportErrors(log),
        {
          onExecute: () => {
            throw new Error("hook failed");
          },
        },
      ],
    });
    const client = new AbortController();
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    client.abort();
    context.resolve();
    const response = await pending;
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(log).not.toHaveBeenCalled();
    expect(await mutationOf(request)?.started).toBe(false);
  });
});

describe("a context failure after the client left", () => {
  it.each([
    ["a refusal (GraphQLError)", gqlError("Not allowed", 403)],
    ["an ordinary Error", new Error("session store down")],
  ])("%s is a cancellation (499)", async (_name, failure) => {
    const context = gate();
    const onResult = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      logger: silent,
      context: () =>
        context.promise.then(() => {
          throw failure;
        }),
      plugins: [{ onResult }],
    });
    const client = new AbortController();
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    client.abort();
    context.resolve();
    const response = await pending;
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(response.body).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
    expect(await mutationOf(request)?.started).toBe(false);
  });
});

describe("an onExecute refusal after the client left", () => {
  it.each([
    ["a query", "{ count }"],
    ["a mutation", "mutation { bump }"],
  ])("%s is a cancellation (499), like an ordinary onExecute failure", async (_name, query) => {
    const context = gate();
    const onResult = vi.fn();
    const server = createServer({
      schema: basicSchema(),
      context: () => context.promise.then(() => ({})),
      plugins: [
        {
          onExecute: () => {
            throw gqlError("Not allowed", 403);
          },
          onResult,
        },
      ],
    });
    const client = new AbortController();
    const request = post({ query }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    client.abort();
    context.resolve();
    const response = await pending;
    expect(response.status).toBe(CLIENT_CLOSED_REQUEST);
    expect(response.body).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
    expect(await mutationOf(request)?.started).toBe(
      query.startsWith("mutation") ? false : undefined,
    );
  });

  it("a drain still wins for an unstarted mutation (drain > disconnect > refusal)", async () => {
    const client = new AbortController();
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: () => {
            void server.control.drain();
            client.abort();
            throw gqlError("Not allowed", 403);
          },
        },
      ],
    });
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const sent = await send(server, request);
    expect(sent.status).toBe(503);
    expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
    expect(await mutationOf(request)?.started).toBe(false);
  });
});

describe("completion of a disconnected mutation", () => {
  it("settled and the drain wait until onResult has seen the result", async () => {
    const hold = gate();
    let errors = 0;
    const seen: Array<string> = [];
    const server = createServer({
      schema: basicSchema({
        Mutation: {
          bump: async () => {
            await hold.promise;
            throw new Error("write failed");
          },
        },
      }),
      plugins: [
        {
          onResult: (payload) => {
            errors += payload.errors?.length ?? 0;
            return undefined;
          },
        },
      ],
    });
    const client = new AbortController();
    const request = post({ query: "mutation { bump }" }, { signal: client.signal });
    const pending = server.handle(request);
    await flush();
    // An M5-style span finalizer: it ends the span with the errors onResult counted.
    void mutationOf(request)?.settled.then(() => seen.push(`settled:${errors}`));
    const drained = server.control.drain().then(() => seen.push(`drained:${errors}`));
    client.abort();
    hold.resolve();
    await drained;
    await pending;
    expect(seen).toEqual(["settled:1", "drained:1"]);
  });
});

/** A server whose mutation has two serial async fields, each held by its own gate. */
const twoFieldServer = (
  options: { slowContext?: Promise<void>; warn?: (...args: Array<unknown>) => void } = {},
) => {
  const events: Array<string> = [];
  const first = gate();
  const second = gate();
  const firstStarted = gate();
  /** Called when the mutation's first resolver runs. */
  const started = vi.fn();
  const server = createServer({
    schema: basicSchema(
      {
        Mutation: {
          bump: async () => {
            started();
            firstStarted.resolve();
            await first.promise;
            events.push("first committed");
            return 1;
          },
          bump2: async () => {
            await second.promise;
            events.push("second committed");
            return 2;
          },
        },
      },
      "extend type Mutation { bump2: Int! }",
    ),
    logger: { warn: options.warn ?? (() => {}), error: () => {} },
    context: async () => {
      await options.slowContext;
      return {};
    },
  });
  return { server, events, first, second, firstStarted, started };
};

/** A wrapper that throws after it has run the execution. */
const failAfterRun = (): Plugin => ({
  wrapExecution: (_request, run) => {
    run();
    throw new Error("wrapper failed");
  },
});

const heldMutation = () => {
  const started = gate();
  const hold = gate();
  const events: Array<string> = [];
  const schema = basicSchema({
    Mutation: {
      bump: async () => {
        started.resolve();
        await hold.promise;
        events.push("committed");
        return 1;
      },
    },
  });
  return { schema, started, hold, events };
};

/** The client stays connected. Only aborting the resolver's own signal releases it. */
const heldQuery = () => {
  const started = gate();
  const probe = { aborted: false };
  const schema = basicSchema({
    Query: {
      hello: (_source, _args, _context, info: GraphQLResolveInfo) =>
        new Promise<string>((resolve) => {
          started.resolve();
          info.getAbortSignal()?.addEventListener(
            "abort",
            () => {
              probe.aborted = true;
              resolve("late");
            },
            { once: true },
          );
        }),
    },
  });
  return { schema, started, probe };
};

const recordUnhandledRejections = () => {
  const unhandled: Array<unknown> = [];
  const listener = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", listener);
  onTestFinished(() => {
    process.off("unhandledRejection", listener);
  });
  return unhandled;
};

describe("control.drain", () => {
  it("waits for every tracked mutation, including the gap between serial fields", async () => {
    const { server, events, first, second, firstStarted } = twoFieldServer();
    const pending = gql(server, "mutation { bump bump2 }");
    await firstStarted.promise;
    const drained = server.control.drain().then(() => events.push("drained"));
    first.resolve();
    await sleep(5);
    expect(events).toEqual(["first committed"]);
    second.resolve();
    await drained;
    expect(events).toEqual(["first committed", "second committed", "drained"]);
    expect((await pending).body).toEqual({ data: { bump: 1, bump2: 2 } });
  });

  it("keeps a started mutation tracked until its work settles when a wrapper throws after it ran", async () => {
    const { schema, events, started, hold } = heldMutation();
    const server = createServer({ schema, logger: silent, plugins: [failAfterRun()] });
    const request = post({ query: "mutation { bump }" });
    const pending = send(server, request);
    await started.promise;
    void mutationOf(request)?.settled.then(() => events.push("settled"));
    const drained = server.control.drain().then(() => events.push("drained"));
    await sleep(5);
    expect(events).toEqual([]);
    hold.resolve();
    await drained;
    expect(events).toEqual(["committed", "settled", "drained"]);
    expect((await pending).status).toBe(500);
  });

  it("aborts a query a wrapper started before it threw, and answers its 500", async () => {
    const { schema, started, probe } = heldQuery();
    const request = post({ query: "{ hello }" });
    const server = createServer({ schema, logger: silent, plugins: [failAfterRun()] });
    const sent = send(server, request);
    await started.promise;
    const answered = await Promise.race([sent, sleep(1000).then(() => "hung" as const)]);
    expect(answered).not.toBe("hung");
    expect(answered === "hung" ? undefined : answered.status).toBe(500);
    expect(probe.aborted).toBe(true);
    expect(signalOf(request)?.aborted).toBe(true);
  });

  it("observes the rejection of an execution a wrapper left running", async () => {
    const unhandled = recordUnhandledRejections();
    const server = createServer({
      // The execution fails as a whole: graphql-js rejects once the core signal aborts.
      schema: heldQuery().schema,
      logger: silent,
      plugins: [failAfterRun()],
    });
    expect((await gql(server, "{ hello }")).status).toBe(500);
    await flush();
    expect(unhandled).toEqual([]);
  });

  it("closes a stream a wrapper left running, and never leaves its failing close unhandled, even when the logger fails", async () => {
    const unhandled = recordUnhandledRejections();
    let returns = 0;
    let entries = 0;
    const schema = basicSchema({}, "type Subscription { tick: Int }");
    Object.assign(schema.getSubscriptionType()?.getFields()["tick"] ?? {}, {
      subscribe: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: false, value: 1 }),
          return: () => {
            returns += 1;
            return Promise.reject(new Error("close failed"));
          },
        }),
      }),
    });
    const server = createServer({
      schema,
      logger: {
        warn: () => {},
        error: () => {
          throw new Error("logger failed");
        },
      },
      plugins: [
        {
          // Only the execution's own entry fails: the source's setup and close go through.
          wrapExecution: (_request, run) => {
            entries += 1;
            const entry = entries;
            const result = run();
            if (entry === 1) {
              throw new Error("wrapper failed");
            }
            return result;
          },
        },
      ],
    });
    const response = await server.handle(
      post({ query: "subscription { tick }" }, { accept: "text/event-stream" }),
    );
    expect(await response.text()).toContain('"message":"Unexpected error."');
    await waitFor(() => returns > 0, "the abandoned stream's return() call");
    await flush();
    expect(unhandled).toEqual([]);
  });

  it("a continuation on mutationOf(req).settled runs before drain() resolves", async () => {
    const { server, events, first, second, firstStarted } = twoFieldServer();
    const request = post({ query: "mutation { bump bump2 }" });
    const pending = server.handle(request);
    await firstStarted.promise;
    void mutationOf(request)?.settled.then(() => events.push("span ended"));
    const drained = server.control.drain().then(() => events.push("drained"));
    first.resolve();
    second.resolve();
    await drained;
    await pending;
    expect(events).toEqual(["first committed", "second committed", "span ended", "drained"]);
  });

  it("refuses new mutations with 503 SERVER_DRAINING, and still serves queries", async () => {
    const onExecute = vi.fn();
    const bump = vi.fn(() => 1);
    const server = createServer({
      schema: basicSchema({ Mutation: { bump } }),
      plugins: [{ onExecute }],
    });
    await server.control.drain();
    expect(server.control.draining()).toBe(true);
    for (const accept of ["application/graphql-response+json", "application/json"]) {
      const sent = await gql(server, "mutation { bump }", { accept });
      expect(sent.status).toBe(503);
      expect(sent.body).toEqual({
        errors: [
          {
            message: "The server is shutting down and accepts no new mutations.",
            extensions: { code: "SERVER_DRAINING", http: { status: 503 } },
          },
        ],
      });
    }
    expect(onExecute).not.toHaveBeenCalled();
    expect(bump).not.toHaveBeenCalled();
    expect((await gql(server, "{ count }")).status).toBe(200);
  });

  it("resolves at once when nothing is running", async () => {
    const server = createServer({ schema: basicSchema() });
    await server.control.drain({ warnAfterMs: 1 });
  });

  it("warnAfterMs logs once when the threshold passes, then every warnAfterMs while blocked", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const warn = vi.fn();
    const { server, first, second, firstStarted } = twoFieldServer({ warn });
    const pending = gql(server, "mutation Pay { bump bump2 }");
    await firstStarted.promise;
    const drained = server.control.drain({ warnAfterMs: 100 });
    await vi.advanceTimersByTimeAsync(99);
    expect(warn).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toBe(
      "gratos-server: drain is waiting for 1 mutation(s) to finish.",
    );
    expect(warn.mock.calls[0]?.[1]).toEqual([{ operation: "Pay", runningMs: expect.any(Number) }]);
    await vi.advanceTimersByTimeAsync(100);
    expect(warn).toHaveBeenCalledTimes(2);
    first.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(warn).toHaveBeenCalledTimes(3);
    second.resolve();
    await drained;
    await vi.advanceTimersByTimeAsync(1000);
    expect(warn).toHaveBeenCalledTimes(3);
    await pending;
  });

  describe("shutdown while a mutation is in a slow context factory (appendix, one gate step)", () => {
    it("drain before the gate: zero resolver calls, started false, 503", async () => {
      const context = gate();
      const { server, started, events } = twoFieldServer({ slowContext: context.promise });
      const request = post({ query: "mutation { bump bump2 }" });
      const pending = send(server, request);
      await flush();
      const drained = server.control.drain();
      let drainDone = false;
      void drained.then(() => (drainDone = true));
      await flush();
      // Nothing was tracked: the drain is already done while the context factory still runs.
      expect(drainDone).toBe(true);
      context.resolve();
      const sent = await pending;
      expect(sent.status).toBe(503);
      expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
      expect(started).not.toHaveBeenCalled();
      expect(events).toEqual([]);
      expect(await mutationOf(request)?.started).toBe(false);
    });

    it("a drain during the context factory wins over an onExecute refusal (503, not 403)", async () => {
      const context = gate();
      const server = createServer({
        schema: basicSchema(),
        context: () => context.promise.then(() => ({})),
        plugins: [readOnly()],
      });
      const request = post({ query: "mutation { bump }" });
      const pending = send(server, request);
      await flush();
      await server.control.drain();
      context.resolve();
      const sent = await pending;
      expect(sent.status).toBe(503);
      expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
      expect(await mutationOf(request)?.started).toBe(false);
    });

    it("a drain started by an onExecute hook wins over a later hook's refusal", async () => {
      const server = createServer({
        schema: basicSchema(),
        plugins: [
          {
            onExecute: () => {
              void server.control.drain();
              return undefined;
            },
          },
          readOnly(),
        ],
      });
      const request = post({ query: "mutation { bump }" });
      const sent = await send(server, request);
      expect(sent.status).toBe(503);
      expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
      expect(await mutationOf(request)?.started).toBe(false);
    });

    it("a context refusal that completes during the drain is a 503", async () => {
      const context = gate();
      const server = createServer({
        schema: basicSchema(),
        context: () =>
          context.promise.then(() => {
            throw gqlError("Not allowed", 403);
          }),
      });
      const request = post({ query: "mutation { bump }" });
      const pending = send(server, request);
      await flush();
      await server.control.drain();
      context.resolve();
      const sent = await pending;
      expect(sent.status).toBe(503);
      expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
    });

    it("an onExecute hook that fails with an ordinary Error during the drain is a 503", async () => {
      const log = vi.fn();
      const server = createServer({
        schema: basicSchema(),
        logger: silent,
        plugins: [
          reportErrors(log),
          {
            onExecute: () => {
              void server.control.drain();
              throw new Error("hook failed");
            },
          },
        ],
      });
      const request = post({ query: "mutation { bump }" });
      const sent = await send(server, request);
      expect(sent.status).toBe(503);
      expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
      expect(log).not.toHaveBeenCalled();
      expect(await mutationOf(request)?.started).toBe(false);
    });

    it("a context factory that fails with an ordinary Error during the drain is a 503 (logged)", async () => {
      const context = gate();
      const error = vi.fn();
      const failure = new Error("session store down");
      const server = createServer({
        schema: basicSchema(),
        logger: { warn: () => {}, error },
        context: () =>
          context.promise.then(() => {
            throw failure;
          }),
      });
      const request = post({ query: "mutation { bump }" });
      const pending = send(server, request);
      await flush();
      await server.control.drain();
      context.resolve();
      const sent = await pending;
      expect(sent.status).toBe(503);
      expect(sent.error?.extensions?.["code"]).toBe("SERVER_DRAINING");
      expect(error).toHaveBeenCalledExactlyOnceWith(
        "gratos-server: the context phase failed.",
        failure,
      );
      expect(await mutationOf(request)?.started).toBe(false);
    });

    it("without a drain, the same failure is a masked 500", async () => {
      const error = vi.fn();
      const server = createServer({
        schema: basicSchema(),
        logger: { warn: () => {}, error },
        context: () => {
          throw new Error("session store down");
        },
      });
      const sent = await gql(server, "mutation { bump }");
      expect(sent.status).toBe(500);
      expect(sent.body).toEqual({
        errors: [{ message: "Unexpected error.", extensions: { http: { status: 500 } } }],
      });
      expect(error).toHaveBeenCalledTimes(1);
    });

    it("drain after the gate: both fields commit before the drain resolves", async () => {
      const context = gate();
      const { server, started, events, first, second, firstStarted } = twoFieldServer({
        slowContext: context.promise,
      });
      const request = post({ query: "mutation { bump bump2 }" });
      const pending = send(server, request);
      context.resolve();
      await firstStarted.promise;
      expect(await mutationOf(request)?.started).toBe(true);
      const drained = server.control.drain().then(() => events.push("services released"));
      first.resolve();
      second.resolve();
      await drained;
      expect(started).toHaveBeenCalledTimes(1);
      expect(events).toEqual(["first committed", "second committed", "services released"]);
      expect((await pending).status).toBe(200);
    });
  });
});

/** How many times a counting execution wrapper runs while a response body is cancelled. */
const wrapperCallsOnCancel = async (abortClientFromCore: boolean): Promise<number> => {
  const client = new AbortController();
  let calls = 0;
  const server = createServer({
    schema: basicSchema(),
    logger: silent,
    plugins: [
      {
        wrapExecution: (_request, run) => {
          calls += 1;
          return run();
        },
      },
    ],
  });
  const request = post({ query: "{ count }" }, { signal: client.signal });
  const response = await server.handle(request);
  if (abortClientFromCore) {
    signalOf(request)?.addEventListener("abort", () => {
      client.abort(new Error("client follows the core"));
    });
  }
  const before = calls;
  await response.body?.cancel();
  await flush();
  return calls - before;
};

describe("abort-link lifetimes", () => {
  it("signalOf(req) still aborts when the client aborts after the JSON response body is read", async () => {
    const client = new AbortController();
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const response = await server.handle(request);
    expect(await response.json()).toEqual({ data: { count: 1 } });
    expect(signalOf(request)?.aborted).toBe(false);
    client.abort(new Error("late client abort"));
    expect(signalOf(request)?.aborted).toBe(true);
  });

  it("detaches the request.signal listener when the core aborts via body cancel", async () => {
    const client = new AbortController();
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const response = await server.handle(request);
    expect(getEventListeners(request.signal, "abort")).toHaveLength(1);
    await response.body?.cancel();
    expect(signalOf(request)?.aborted).toBe(true);
    expect(getEventListeners(request.signal, "abort")).toHaveLength(0);
  });

  it("does not enter the execution wrappers again when a core abort listener aborts the client", async () => {
    expect(await wrapperCallsOnCancel(true)).toBe(await wrapperCallsOnCancel(false));
  });

  it("follows a client abort that fires while the core adds its listener", async () => {
    const client = new AbortController();
    const reason = new Error("client gone while linking");
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const add = request.signal.addEventListener.bind(request.signal);
    let aborted = false;
    request.signal.addEventListener = (...args: Parameters<AbortSignal["addEventListener"]>) => {
      add(...args);
      if (!aborted) {
        aborted = true;
        client.abort(reason);
      }
    };
    const response = await server.handle(request);
    expect(response.status).toBe(499);
    expect(signalOf(request)?.aborted).toBe(true);
    expect(signalOf(request)?.reason).toBe(reason);
  });

  it("keeps shutdown reason and origin when removeEventListener triggers a client abort during closeStreams()", async () => {
    const client = new AbortController();
    const clientReason = new Error("client disconnect");
    const schema = basicSchema({}, "type Subscription { tick: Int }");
    const tick = schema.getSubscriptionType()?.getFields()["tick"];
    if (tick === undefined) {
      throw new Error("no tick");
    }
    tick.subscribe = () => ({
      [Symbol.asyncIterator]() {
        return {
          next: () => new Promise(() => {}),
          return: () => Promise.resolve({ done: true, value: undefined }),
        };
      },
    });
    const server = createServer({ schema });
    const request = post(
      { query: "subscription { tick }" },
      { accept: "text/event-stream", signal: client.signal },
    );
    const origRemove = request.signal.removeEventListener.bind(request.signal);
    let removeCalls = 0;
    request.signal.removeEventListener = (
      ...args: Parameters<AbortSignal["removeEventListener"]>
    ) => {
      removeCalls += 1;
      client.abort(clientReason);
      origRemove(...args);
    };
    const response = await server.handle(request);
    server.control.closeStreams();
    await response.body?.cancel();
    const core = signalOf(request);
    expect(removeCalls).toBeGreaterThanOrEqual(1);
    expect(core?.aborted).toBe(true);
    expect(core !== undefined ? abortKindOfSignal(core) : undefined).toBe("shutdown");
    expect(core?.reason).not.toBe(clientReason);
    expect(core?.reason).toMatchObject({ name: "AbortError" });
    expect(getEventListeners(request.signal, "abort")).toHaveLength(0);
  });

  it("still aborts the core signal and resolves body cancel when removeEventListener throws", async () => {
    const boom = new Error("removeEventListener boom");
    const reported: Array<unknown> = [];
    const onUncaught = (error: unknown): void => {
      if (error !== boom) {
        throw error;
      }
      reported.push(error);
    };
    process.on("uncaughtException", onUncaught);
    try {
      const client = new AbortController();
      const server = createServer({ schema: basicSchema() });
      const request = post({ query: "{ count }" }, { signal: client.signal });
      let removeCalls = 0;
      request.signal.removeEventListener = () => {
        removeCalls += 1;
        throw boom;
      };
      const response = await server.handle(request);
      await expect(response.body?.cancel()).resolves.toBeUndefined();
      // Let any EventTarget async rethrow (on main) settle while the scoped listener is active.
      await flush();
      const core = signalOf(request);
      expect(removeCalls).toBe(1);
      expect(core?.aborted).toBe(true);
      expect(core !== undefined ? abortKindOfSignal(core) : undefined).toBe("client");
      // Reported asynchronously, as EventTarget reports a throwing listener.
      expect(reported).toEqual([boom]);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  it("detaches the request.signal listener on client abort and still forwards client reason when removeEventListener throws", async () => {
    const client = new AbortController();
    const server = createServer({ schema: basicSchema() });
    const request = post({ query: "{ count }" }, { signal: client.signal });
    const response = await server.handle(request);
    expect(getEventListeners(request.signal, "abort")).toHaveLength(1);
    const reason = new Error("client gone");
    client.abort(reason);
    expect(signalOf(request)?.aborted).toBe(true);
    expect(signalOf(request)?.reason).toBe(reason);
    expect(getEventListeners(request.signal, "abort")).toHaveLength(0);
    await response.text();

    const boom = new Error("removeEventListener boom on forwardAbort");
    const reported: Array<unknown> = [];
    const onUncaught = (error: unknown): void => {
      if (error !== boom) {
        throw error;
      }
      reported.push(error);
    };
    process.on("uncaughtException", onUncaught);
    try {
      const client2 = new AbortController();
      const request2 = post({ query: "{ count }" }, { signal: client2.signal });
      request2.signal.removeEventListener = () => {
        throw boom;
      };
      const response2 = await server.handle(request2);
      const reason2 = new Error("client gone 2");
      client2.abort(reason2);
      await flush();
      expect(signalOf(request2)?.aborted).toBe(true);
      expect(signalOf(request2)?.reason).toBe(reason2);
      expect(getEventListeners(request2.signal, "abort")).toHaveLength(0);
      expect(reported).toEqual([boom]);
      await response2.text();
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  it("a deferred resolver's signal still follows client abort while @defer is streaming", async () => {
    const client = new AbortController();
    const deferred = gate();
    let execution: AbortSignal | undefined;
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: (_source, _args, _ctx, info: GraphQLResolveInfo) => {
            execution = info.getAbortSignal();
            return deferred.promise.then(() => "late");
          },
        },
      }),
      plugins: [incremental()],
    });
    const request = post(
      { query: "{ count ... @defer { hello } }" },
      { accept: "multipart/mixed", signal: client.signal },
    );
    const response = await server.handle(request);
    const reader = response.body?.getReader();
    const first = await reader?.read();
    expect(first?.done).toBe(false);
    // The deferred work starts on the next pull.
    const rest = reader?.read();
    await waitFor(() => execution !== undefined, "the deferred resolver's start");
    expect(execution?.aborted).toBe(false);
    client.abort();
    expect(execution?.aborted).toBe(true);
    deferred.resolve();
    expect((await rest)?.done).toBe(true);
  });

  it("a stream's return() waiting on signalOf(req) still sees client abort", async () => {
    const client = new AbortController();
    const closing = gate();
    let returnSawAbort = false;
    const request = post(
      { query: "{ items @stream(initialCount: 1) }" },
      { accept: "multipart/mixed", signal: client.signal },
    );
    const items = [1, null];
    const schema = makeSchema("type Query { items: [Int!] }", {
      Query: {
        // Its null item fails the stream, so graphql-js closes the source.
        items: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.resolve({ done: false, value: items.shift() }),
            return: () =>
              new Promise((resolve) => {
                closing.resolve();
                signalOf(request)?.addEventListener(
                  "abort",
                  () => {
                    returnSawAbort = true;
                    resolve({ done: true, value: undefined });
                  },
                  { once: true },
                );
              }),
          }),
        }),
      },
    });
    const server = createServer({ schema, plugins: [incremental()] });
    const response = await server.handle(request);
    const requestSignal = signalOf(request);
    const reading = response.text();
    await closing.promise;
    expect(requestSignal?.aborted).toBe(false);
    client.abort();
    expect(requestSignal?.aborted).toBe(true);
    await waitFor(() => returnSawAbort, "return() seeing client abort");
    await reading;
  });

  it.each([
    ["body: null (204)", () => new Response(null, { status: 204 })],
    ["body: text (200)", () => new Response("early", { status: 200 })],
  ])(
    "onRequest early Response (%s) still forwards client abort to signalOf(req)",
    async (_name, make) => {
      const client = new AbortController();
      const server = createServer({
        schema: basicSchema(),
        plugins: [{ onRequest: () => make() }],
      });
      const request = post({ query: "{ count }" }, { signal: client.signal });
      const response = await server.handle(request);
      await response.text();
      expect(signalOf(request)?.aborted).toBe(false);
      client.abort();
      expect(signalOf(request)?.aborted).toBe(true);
    },
  );
});
