// control.closeStreams() (docs/plan.html D8): a shutdown ends every subscription so its client
// subscribes again, to another instance, without the deploy waiting for the stream. An open
// stream ends cleanly without `event: complete` and its source is stopped; a source setup still
// pending gets a 503 SERVER_SHUTTING_DOWN at once (its signal aborted); a new subscription gets
// the 503 and its setup never runs; one-shot SSE answers and every other request are untouched.
import { describe, expect, it } from "vitest";

import { createServer, incremental, signalOf } from "../src/index.ts";
import type { GqlInfo, Server } from "../src/index.ts";
import { abortKindOfSignal } from "../src/core/abortReason.ts";
import { gate, gql, post, send, waitFor } from "./support/http.ts";
import type { WireBody } from "./support/http.ts";
import { fieldOf, makeSchema } from "./support/schema.ts";
import { readMultipart, readSse, readUntil } from "./support/stream.ts";

const SSE = { accept: "text/event-stream" } as const;

/** A schema with probes: an endless source, a source whose setup is held, and a query. */
const fixture = () => {
  const seen = {
    /** The `forever` source's signal, and whether its generator's `finally` ran. */
    foreverSignal: undefined as AbortSignal | undefined,
    foreverStopped: false,
    /** How many times the held setup started, its signal, and whether it was released. */
    setups: 0,
    setupSignal: undefined as AbortSignal | undefined,
    setupReturned: 0,
  };
  const releaseSetup = gate();
  const setupStarted = gate();
  const schema = makeSchema(
    `
      type Query { hello: String, later: String }
      type Subscription { forever: Int, held: Int, refused: Int }
    `,
    { Query: { hello: () => "world", later: () => "later" } },
  );
  Object.assign(fieldOf(schema, "Subscription.forever"), {
    async *subscribe(_source: unknown, _args: unknown, _ctx: unknown, info: GqlInfo) {
      seen.foreverSignal = info.signal;
      try {
        for (let index = 1; ; index += 1) {
          yield index;
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 5);
          });
        }
      } finally {
        seen.foreverStopped = true;
      }
    },
    resolve: (payload: number) => payload,
  });
  Object.assign(fieldOf(schema, "Subscription.held"), {
    subscribe: async (_source: unknown, _args: unknown, _ctx: unknown, info: GqlInfo) => {
      seen.setups += 1;
      seen.setupSignal = info.signal;
      setupStarted.resolve();
      await releaseSetup.promise;
      return {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: false, value: 1 }),
          return: () => {
            seen.setupReturned += 1;
            return Promise.resolve({ done: true, value: undefined });
          },
        }),
      };
    },
    resolve: (payload: number) => payload,
  });
  Object.assign(fieldOf(schema, "Subscription.refused"), {
    subscribe: () => {
      throw new Error("not allowed");
    },
  });
  const server: Server = createServer({
    schema,
    plugins: [incremental()],
    logger: { warn: () => {}, error: () => {} },
  });
  return { server, seen, releaseSetup, setupStarted };
};

/** The text of a response, parsed as JSON, for an equality check. */
const jsonOf = async (response: Response): Promise<WireBody> => {
  const parsed: WireBody = JSON.parse(await response.text());
  return parsed;
};

const SHUTTING_DOWN = {
  errors: [
    {
      message: "The server is shutting down; subscribe again.",
      extensions: { code: "SERVER_SHUTTING_DOWN", http: { status: 503 } },
    },
  ],
};

describe("control.closeStreams()", () => {
  it("ends an open subscription stream cleanly, without event: complete, and stops its source", async () => {
    const { server, seen } = fixture();
    const request = post({ query: "subscription { forever }" }, SSE);
    const response = await server.handle(request);
    expect(response.status).toBe(200);
    if (response.body === null) {
      throw new Error("no body");
    }
    const { text, reader } = await readUntil(response.body, (sofar) =>
      sofar.includes('"forever":2'),
    );
    expect(server.control.closingStreams()).toBe(false);
    server.control.closeStreams();
    expect(server.control.closingStreams()).toBe(true);
    // The body ends at once, cleanly (a read gives done, never an error).
    let rest = "";
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      rest += decoder.decode(value, { stream: true });
    }
    const names = readSse(text + rest).names;
    expect(names).not.toContain("complete");
    expect(names.every((name) => name === "next")).toBe(true);
    await waitFor(() => seen.foreverStopped, "the source's finally");
    // The core signal and the source's own signal were aborted for a shutdown, not a client.
    const core = signalOf(request);
    expect(core?.aborted).toBe(true);
    expect(core === undefined ? undefined : abortKindOfSignal(core)).toBe("shutdown");
    expect(seen.foreverSignal?.aborted).toBe(true);
  });

  it("answers a subscription whose source setup is held with a 503 while the setup is still held, aborting the setup's signal", async () => {
    const { server, seen, releaseSetup, setupStarted } = fixture();
    const answered = server.handle(post({ query: "subscription { held }" }, SSE));
    await setupStarted.promise;
    let settled = false;
    void answered.then(() => {
      settled = true;
    });
    server.control.closeStreams();
    // The setup is still held: the answer does not wait for it.
    await waitFor(() => settled, "the 503");
    const response = await answered;
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toMatch(/^application\/graphql-response\+json/);
    expect(await jsonOf(response)).toEqual(SHUTTING_DOWN);
    expect(seen.setupSignal?.aborted).toBe(true);
    expect(seen.setupSignal === undefined ? undefined : abortKindOfSignal(seen.setupSignal)).toBe(
      "shutdown",
    );
    // Released only after the response ended. A source that opens after its signal
    // aborted is closed (src/engine/subscribe.ts): nothing it gives is ever pulled or sent.
    releaseSetup.resolve();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(seen.setups).toBe(1);
  });

  it("answers a subscription that starts after the call with the 503, and never runs its setup", async () => {
    const { server, seen } = fixture();
    server.control.closeStreams();
    for (const accept of ["text/event-stream", "text/event-stream, application/json"]) {
      const response = await server.handle(post({ query: "subscription { held }" }, { accept }));
      expect(response.status).toBe(503);
      expect(await jsonOf(response)).toEqual(SHUTTING_DOWN);
    }
    expect(seen.setups).toBe(0);
  });

  it("leaves a one-shot SSE answer and every other request alone", async () => {
    const { server } = fixture();
    server.control.closeStreams();
    // A query over JSON.
    const query = await gql(server, "{ hello }");
    expect(query.status).toBe(200);
    expect(query.body).toEqual({ data: { hello: "world" } });
    // A query to an SSE-only client: one next event, then complete.
    const sse = await server.handle(post({ query: "{ hello }" }, SSE));
    expect(sse.status).toBe(200);
    expect(readSse(await sse.text()).names).toEqual(["next", "complete"]);
    // A request error to an SSE-only client: the same one-shot answer.
    const invalid = await server.handle(post({ query: "{ nope }" }, SSE));
    expect(readSse(await invalid.text()).names).toEqual(["next", "complete"]);
    // A deferred query over multipart/mixed.
    const deferred = await server.handle(
      post({ query: "{ hello ... @defer { later } }" }, { accept: "multipart/mixed" }),
    );
    expect(deferred.status).toBe(200);
    const parts = readMultipart(await deferred.text());
    expect(parts.at(-1)?.hasNext).toBe(false);
    // A subscription refused by validation is a request error, answered as usual.
    const unknown = await server.handle(post({ query: "subscription { nope }" }, SSE));
    expect(unknown.status).toBe(200);
    const { names, payloads } = readSse(await unknown.text());
    expect(names).toEqual(["next", "complete"]);
    expect(payloads[0]?.errors?.[0]?.message).toMatch(/nope/);
    // A JSON client gets its 400.
    const unknownJson = await send(server, post({ query: "subscription { nope }" }));
    expect(unknownJson.status).toBe(400);
  });

  it("leaves a subscription answered with a one-shot error alone", async () => {
    const { server } = fixture();
    // A subscription whose setup fails answers with one error event and complete, which is
    // still unread when the call comes: it is no longer tracked once answered.
    const response = await server.handle(post({ query: "subscription { refused }" }, SSE));
    server.control.closeStreams();
    expect(readSse(await response.text()).names).toEqual(["next", "complete"]);
  });

  it.each([
    ["closeStreams()", "at once", 503],
    ["closeStreams()", "later", 503],
    ["the client leaving", "at once", 499],
    ["the client leaving", "later", 499],
  ])(
    "logs the failed cleanup of a source that %s kept from opening: its setup answers %s",
    async (cause, answers, status) => {
      const failure = new Error("cleanup failed");
      const logged: Array<ReadonlyArray<unknown>> = [];
      const client = new AbortController();
      const setup = gate();
      let returned = 0;
      const source = {
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise<never>(() => {}),
          return: () => {
            returned += 1;
            return Promise.reject(failure);
          },
        }),
      };
      const schema = makeSchema(`type Query { hello: String } type Subscription { late: Int }`, {
        Query: { hello: () => "world" },
      });
      Object.assign(fieldOf(schema, "Subscription.late"), {
        subscribe: () => {
          if (cause === "closeStreams()") {
            server.control.closeStreams();
          } else {
            client.abort();
          }
          return answers === "at once" ? source : setup.promise.then(() => source);
        },
      });
      const server: Server = createServer({
        schema,
        logger: {
          warn: () => {},
          error: (...entry) => {
            logged.push(entry);
            // Vitest fails if a logger that throws becomes an unhandled rejection.
            throw new Error("the logger failed");
          },
        },
      });
      const request = post({ query: "subscription { late }" }, SSE);
      const response = await server.handle(new Request(request, { signal: client.signal }));
      expect(response.status).toBe(status);
      setup.resolve();
      await waitFor(() => logged.length > 0, "the failed cleanup in the log");
      expect(logged).toEqual([["gratos-server: closing a streamed result failed.", failure]]);
      expect(returned).toBe(1);
    },
  );

  it.each(["closeStreams()", "the client leaving"])(
    "logs a late source that cannot give its iterator, after %s",
    async (cause) => {
      const failure = new Error("no iterator");
      const logged: Array<ReadonlyArray<unknown>> = [];
      const client = new AbortController();
      const setup = gate();
      const source = {
        [Symbol.asyncIterator]: () => {
          throw failure;
        },
      };
      const schema = makeSchema(`type Query { hello: String } type Subscription { late: Int }`, {
        Query: { hello: () => "world" },
      });
      Object.assign(fieldOf(schema, "Subscription.late"), {
        subscribe: () => {
          if (cause === "closeStreams()") {
            server.control.closeStreams();
          } else {
            client.abort();
          }
          return setup.promise.then(() => source);
        },
      });
      const server: Server = createServer({
        schema,
        logger: { warn: () => {}, error: (...entry) => logged.push(entry) },
      });
      const request = post({ query: "subscription { late }" }, SSE);
      await server.handle(new Request(request, { signal: client.signal }));
      setup.resolve();
      await waitFor(() => logged.length > 0, "the failure in the log");
      expect(logged).toEqual([["gratos-server: closing a streamed result failed.", failure]]);
    },
  );

  it("answers with the 503 at once when the call lands as the setup resolves, without waiting for the source's return()", async () => {
    // The setup resolves with a source whose return() is held, and closeStreams() is called as it
    // resolves: the race in encode still picks the result, and the call lands before encode
    // reads it. The source is closed in the background.
    const releaseReturn = gate();
    let returned = 0;
    const schema = makeSchema(`type Query { hello: String } type Subscription { held: Int }`, {
      Query: { hello: () => "world" },
    });
    Object.assign(fieldOf(schema, "Subscription.held"), {
      subscribe: () =>
        Promise.resolve({
          [Symbol.asyncIterator]() {
            // The core asks for the iterator as it makes the setup's result: this runs after that
            // result has won the race in encode, and before encode reads it.
            queueMicrotask(() => {
              server.control.closeStreams();
            });
            return this;
          },
          next: () => new Promise<never>(() => {}),
          return: async () => {
            await releaseReturn.promise;
            returned += 1;
            return { done: true, value: undefined };
          },
        }),
      resolve: (payload: number) => payload,
    });
    const server: Server = createServer({
      schema,
      logger: { warn: () => {}, error: () => {} },
    });
    let settled = false;
    const answered = server.handle(post({ query: "subscription { held }" }, SSE));
    void answered.then(() => {
      settled = true;
    });
    // return() is still held: the answer does not wait for it.
    await waitFor(() => settled, "the 503");
    const response = await answered;
    expect(response.status).toBe(503);
    expect(await jsonOf(response)).toEqual(SHUTTING_DOWN);
    expect(returned).toBe(0);
    releaseReturn.resolve();
    await waitFor(() => returned === 1, "the source's return()");
  });

  it("sends a one-shot subscription error whole when the call lands while it is framed", async () => {
    // The setup failed (an errors-only result): a result hook calls closeStreams() while the
    // answer is being built. The subscription is no longer tracked by then, so its error event
    // and complete go out whole.
    const schema = makeSchema(`type Query { hello: String } type Subscription { refused: Int }`, {
      Query: { hello: () => "world" },
    });
    Object.assign(fieldOf(schema, "Subscription.refused"), {
      subscribe: () => {
        throw new Error("not allowed");
      },
    });
    const server: Server = createServer({
      schema,
      plugins: [
        {
          onResult: () => {
            server.control.closeStreams();
          },
        },
      ],
      logger: { warn: () => {}, error: () => {} },
    });
    const response = await server.handle(post({ query: "subscription { refused }" }, SSE));
    expect(server.control.closingStreams()).toBe(true);
    expect(response.status).toBe(200);
    const { names, payloads } = readSse(await response.text());
    expect(names).toEqual(["next", "complete"]);
    expect(payloads[0]?.errors?.[0]?.message).toBe("not allowed");
  });

  it("sends a failed source's error and complete whole when a result hook calls it on that error", async () => {
    // The source failed mid-stream: the subscription has ended on its own (the core signal is
    // aborted with "source"), and its error is the last payload. A result hook that calls
    // closeStreams() on it cannot turn that end into a reconnect: the error event and complete go
    // out whole, as for a setup that failed.
    const schema = makeSchema(`type Query { hello: String } type Subscription { failing: Int }`, {
      Query: { hello: () => "world" },
    });
    Object.assign(fieldOf(schema, "Subscription.failing"), {
      async *subscribe() {
        yield 1;
        throw new Error("source failed");
      },
      resolve: (payload: number) => payload,
    });
    const server: Server = createServer({
      schema,
      plugins: [
        {
          onResult: (payload) => {
            if (payload.errors !== undefined) {
              server.control.closeStreams();
            }
          },
        },
      ],
      logger: { warn: () => {}, error: () => {} },
    });
    const response = await server.handle(post({ query: "subscription { failing }" }, SSE));
    expect(response.status).toBe(200);
    const { names, payloads } = readSse(await response.text());
    expect(server.control.closingStreams()).toBe(true);
    expect(names).toEqual(["next", "next", "complete"]);
    expect(payloads[0]?.data).toEqual({ failing: 1 });
    expect(payloads[1]?.errors?.[0]?.message).toBe("source failed");
  });

  it("ends the subscriptions opened before each call, and only those", async () => {
    const { server, seen } = fixture();
    server.control.closeStreams();
    server.control.closeStreams();
    expect(server.control.closingStreams()).toBe(true);
    const response = await server.handle(post({ query: "subscription { forever }" }, SSE));
    expect(response.status).toBe(503);
    expect(seen.foreverSignal).toBeUndefined();
  });
});
