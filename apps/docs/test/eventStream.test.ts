// The subscribe function (app/relay/eventStream.ts): it resubscribes only when a stream ends
// without `event: complete`, its connection drops, its fetch gets no answer, or a server shutting
// down refuses it (a 503 SERVER_SHUTTING_DOWN, docs/plan.html D8), never after one that completes, another refusal, or a
// payload it cannot read, and stops when unsubscribed. A documentId the server no longer trusts
// hands over to onStaleDocument (the browser reloads the page once).
import type { GraphQLResponse, RequestParameters } from "relay-runtime";
import { describe, expect, it } from "vitest";

import { createSubscribe } from "../app/relay/eventStream.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { until } from "./support/serve.ts";

const { params } = searchPaletteSubscription;

/** A body that sends `text`, then fails as a dropped connection does (undici's "terminated"). */
const dropped = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      if (text !== "") {
        controller.enqueue(new TextEncoder().encode(text));
      }
      setTimeout(() => {
        controller.error(new TypeError("terminated"));
      }, 5);
    },
  });

/** A body that sends each of `parts` as its own chunk, then ends. */
const chunked = (parts: ReadonlyArray<string>) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(new TextEncoder().encode(part));
      }
      controller.close();
    },
  });

/** `text` with CRLF line endings. */
const crlf = (text: string) => text.replaceAll("\n", "\r\n");

/** A fetch that answers each call with the next of `bodies`, as an event stream. */
const fakeFetch = (bodies: ReadonlyArray<string | ReadableStream<Uint8Array>>) => {
  const calls: Array<RequestInit | undefined> = [];
  const fetch = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push(init);
    const body = bodies[calls.length - 1] ?? "";
    return Promise.resolve(
      new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );
  };
  return { fetch, calls };
};

/** The search's stages, in the order it sends them. */
const STAGES = ["TITLES", "FULL_TEXT", "RANKED"] as const;
/** The payload of the search's nth event (from 1). */
const event = (n: 1 | 2 | 3) => ({ data: { search: { query: "relay", stage: STAGES[n - 1] } } });
const next = (n: 1 | 2 | 3) => `event: next\ndata: ${JSON.stringify(event(n))}\n\n`;
const complete = "event: complete\ndata:\n\n";

/**
 * A fetch that answers each call with the next of `responses` (made fresh per call); one that
 * throws rejects the call, as fetch() does when no answer arrives.
 */
const answering = (responses: ReadonlyArray<() => Response>) => {
  const calls: Array<RequestInit | undefined> = [];
  const fetch = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push(init);
    const make = responses[calls.length - 1];
    return new Promise((resolve) => {
      resolve(make === undefined ? new Response("", { status: 200 }) : make());
    });
  };
  return { fetch, calls };
};

/** A fetch that gets no answer (the old instance gone, the new one not reached yet). */
const unreachable = (): Response => {
  throw new TypeError("Failed to fetch");
};

/** gratos-server's answer to a subscription once closeStreams() was called. */
const shuttingDown = () =>
  new Response(
    JSON.stringify({
      errors: [
        {
          message: "The server is shutting down; subscribe again.",
          extensions: { code: "SERVER_SHUTTING_DOWN", http: { status: 503 } },
        },
      ],
    }),
    { status: 503, headers: { "content-type": "application/graphql-response+json" } },
  );

const sse = (text: string) => () =>
  new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });

const run = (
  fetch: typeof globalThis.fetch,
  request: RequestParameters = params,
  onStaleDocument?: () => boolean,
) => {
  const received: Array<GraphQLResponse> = [];
  const state = { completed: false, error: undefined as Error | undefined };
  const subscription = createSubscribe({
    url: "/graphql",
    fetch,
    reconnectDelayMs: 1,
    onStaleDocument,
  })(request, {
    query: "relay",
  }).subscribe({
    next: (payload) => {
      received.push(payload);
    },
    complete: () => {
      state.completed = true;
    },
    error: (error: Error) => {
      state.error = error;
    },
  });
  return { received, state, subscription };
};

describe("the subscribe function", () => {
  it("does not resubscribe after a stream that completes", async () => {
    const fake = fakeFetch([`: a heartbeat\n\n${next(1)}${next(2)}${complete}`]);
    const { received, state } = run(fake.fetch);
    await until(() => (state.completed ? true : undefined));
    expect(received).toEqual([event(1), event(2)]);
    expect(fake.calls).toHaveLength(1);
    expect(new Headers(fake.calls[0]?.headers).get("accept")).toBe("text/event-stream");
  });

  it("completes when a CRLF line ending is split across chunks, as when it is not", async () => {
    const whole = `${crlf(next(1))}${crlf(complete)}`;
    const split = whole.lastIndexOf("\r\n") + 1;
    for (const parts of [[whole], [whole.slice(0, split), whole.slice(split)]]) {
      const fake = fakeFetch([chunked(parts)]);
      const { received, state } = run(fake.fetch);
      await until(() => (state.completed || state.error !== undefined ? true : undefined));
      expect(state.error).toBeUndefined();
      expect(received).toEqual([event(1)]);
      expect(fake.calls).toHaveLength(1);
    }
  });

  it("resubscribes after a stream that ends without event: complete", async () => {
    const fake = fakeFetch([next(1), `${next(2)}${complete}`]);
    const { received, state } = run(fake.fetch);
    await until(() => (state.completed ? true : undefined));
    expect(fake.calls).toHaveLength(2);
    expect(received).toHaveLength(2);
  });

  it("fails once streams keep ending without a single event", async () => {
    const fake = fakeFetch(["", "", "", "", "", "", ""]);
    const { state } = run(fake.fetch);
    await until(() => state.error);
    // The first attempt, then five reconnects.
    expect(fake.calls).toHaveLength(6);
  });

  it("resubscribes after the connection drops once the stream is established", async () => {
    const fake = fakeFetch([dropped(next(1)), `${next(2)}${complete}`]);
    const { received, state } = run(fake.fetch);
    await until(() => (state.completed || state.error !== undefined ? true : undefined));
    expect(state.error).toBeUndefined();
    expect(fake.calls).toHaveLength(2);
    expect(received).toEqual([event(1), event(2)]);
  });

  it("fails once connections keep dropping without a single event, as streams that end do", async () => {
    const fake = fakeFetch(Array.from({ length: 7 }, () => dropped("")));
    const { state } = run(fake.fetch);
    await until(() => state.error);
    // The first attempt, then five reconnects.
    expect(fake.calls).toHaveLength(6);
  });

  it("fails, and never resubscribes, on a payload it cannot parse", async () => {
    const fake = fakeFetch(["event: next\ndata: {not json\n\n", `${next(1)}${complete}`]);
    const { received, state } = run(fake.fetch);
    await until(() => state.error);
    expect(state.error).toBeInstanceOf(SyntaxError);
    expect(received).toEqual([]);
    expect(fake.calls).toHaveLength(1);
  });

  it("resubscribes after a 503 SERVER_SHUTTING_DOWN (the old instance of a deploy)", async () => {
    const fake = answering([shuttingDown, sse(`${next(1)}${complete}`)]);
    const { received, state } = run(fake.fetch);
    await until(() => (state.completed || state.error !== undefined ? true : undefined));
    expect(state.error).toBeUndefined();
    expect(fake.calls).toHaveLength(2);
    expect(received).toEqual([event(1)]);
  });

  it("resubscribes after a stream that a deploy ends mid-way, then a 503, then a new instance", async () => {
    const fake = answering([sse(next(1)), shuttingDown, sse(`${next(2)}${complete}`)]);
    const { received, state } = run(fake.fetch);
    await until(() => (state.completed || state.error !== undefined ? true : undefined));
    expect(state.error).toBeUndefined();
    expect(fake.calls).toHaveLength(3);
    expect(received).toEqual([event(1), event(2)]);
  });

  it("resubscribes after a 503, then a fetch that gets no answer, then a new instance", async () => {
    const fake = answering([shuttingDown, unreachable, sse(`${next(1)}${complete}`)]);
    const { received, state } = run(fake.fetch);
    await until(() => (state.completed || state.error !== undefined ? true : undefined));
    expect(state.error).toBeUndefined();
    expect(fake.calls).toHaveLength(3);
    expect(received).toEqual([event(1)]);
  });

  it("fails once fetches keep getting no answer, as streams that end do", async () => {
    const fake = answering(Array.from({ length: 10 }, () => unreachable));
    const { state } = run(fake.fetch);
    await until(() => state.error);
    expect(state.error?.message).toBe("The subscription kept ending without completing.");
    expect(state.error?.cause).toEqual(new TypeError("Failed to fetch"));
    // The first fetch, then five reconnects.
    expect(fake.calls).toHaveLength(6);
  });

  it("fails, and never resubscribes, on any other refusal", async () => {
    for (const refusal of [
      () => new Response("{}", { status: 503 }),
      () => new Response(JSON.stringify({ errors: [{ message: "no" }] }), { status: 400 }),
    ]) {
      const fake = answering([refusal, sse(`${next(1)}${complete}`)]);
      const { state } = run(fake.fetch);
      await until(() => state.error);
      expect(state.error?.message).toMatch(/HTTP (503|400)/);
      expect(fake.calls).toHaveLength(1);
    }
  });

  it("hands a retired documentId to onStaleDocument, and stops when it reloads", async () => {
    const stale = `event: next\ndata: ${JSON.stringify({
      errors: [
        {
          message: "Unknown documentId.",
          extensions: { code: "PERSISTED_DOCUMENT_NOT_FOUND" },
        },
      ],
    })}\n\n${complete}`;
    let reloads = 0;
    const fake = answering([sse(stale), sse(`${next(1)}${complete}`)]);
    const { received, state } = run(fake.fetch, params, () => {
      reloads += 1;
      return true;
    });
    await until(() => (reloads > 0 ? true : undefined));
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    // The page is reloading: nothing reaches Relay, and the subscription never settles.
    expect(received).toEqual([]);
    expect(state).toEqual({ completed: false, error: undefined });
    expect(fake.calls).toHaveLength(1);

    // When the guard forbids a reload, the error reaches Relay as any payload.
    const again = answering([sse(stale)]);
    const forbidden = run(again.fetch, params, () => false);
    await until(() => (forbidden.state.completed ? true : undefined));
    expect(forbidden.received).toHaveLength(1);
  });

  it("fails at once, with no fetch and no retry, when the operation has no persisted id", async () => {
    const fake = answering([sse(`${next(1)}${complete}`)]);
    // A long reconnect delay: a retry would take seconds, so only a failure at once passes.
    const received: Array<GraphQLResponse> = [];
    let failure: Error | undefined;
    createSubscribe({ url: "/graphql", fetch: fake.fetch, reconnectDelayMs: 60_000 })(
      {
        cacheID: "unpersisted",
        id: null,
        text: "subscription Unpersisted { __typename }",
        name: "Unpersisted",
        operationKind: "subscription",
        metadata: {},
      },
      { query: "relay" },
    ).subscribe({
      next: (payload) => {
        received.push(payload);
      },
      error: (error: Error) => {
        failure = error;
      },
    });
    await until(() => failure);
    expect(failure?.message).toMatch(/has no persisted id/);
    expect(fake.calls).toHaveLength(0);
    expect(received).toEqual([]);
  });

  it("aborts the request when unsubscribed, and never resubscribes", async () => {
    let signal: AbortSignal | undefined;
    const fetch = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      signal = init?.signal ?? undefined;
      // A stream that stays open until the request is aborted.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(next(1)));
          init?.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("aborted", "AbortError"));
          });
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    };
    const { received, state, subscription } = run(fetch);
    await until(() => (received.length === 1 ? true : undefined));
    subscription.unsubscribe();
    expect(signal?.aborted).toBe(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(state).toEqual({ completed: false, error: undefined });
  });
});
