// The subscribe function (app/relay/eventStream.ts): it resubscribes only when a stream ends
// without `event: complete`, never after one that completes, and stops when unsubscribed.
import type { GraphQLResponse, RequestParameters } from "relay-runtime";
import { describe, expect, it } from "vitest";

import { createSubscribe } from "../app/relay/eventStream.ts";
import liveTickSubscription from "../src/generated/relay/liveTickSubscription.graphql.ts";
import { until } from "./support/serve.ts";

const { params } = liveTickSubscription;

/** A fetch that answers each call with the next of `bodies`, as an event stream. */
const fakeFetch = (bodies: ReadonlyArray<string>) => {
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

const next = (n: number) => `event: next\ndata: {"data":{"tick":{"n":${n},"of":3}}}\n\n`;
const complete = "event: complete\ndata:\n\n";

const run = (fetch: typeof globalThis.fetch, request: RequestParameters = params) => {
  const received: Array<GraphQLResponse> = [];
  const state = { completed: false, error: undefined as Error | undefined };
  const subscription = createSubscribe({ url: "/graphql", fetch, reconnectDelayMs: 1 })(request, {
    count: 3,
    everyMs: 50,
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
    expect(received).toEqual([
      { data: { tick: { n: 1, of: 3 } } },
      { data: { tick: { n: 2, of: 3 } } },
    ]);
    expect(fake.calls).toHaveLength(1);
    expect(new Headers(fake.calls[0]?.headers).get("accept")).toBe("text/event-stream");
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
