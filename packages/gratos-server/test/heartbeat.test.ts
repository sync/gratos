// The SSE heartbeat (docs/plan.html D1): a comment line once an interval passes with no event,
// driven by reads. Fake timers (setTimeout and clearTimeout only, so the event loop still turns):
// an idle stream with a waiting reader gets one per interval, a busy one none, a reader that stops
// reading nothing while it is stopped; a source that fails during a pause raises no unhandled
// rejection; the source never has two next() calls in flight; nothing is sent once the stream
// has ended or was cancelled.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createServer } from "../src/index.ts";
import { flush, post } from "./support/http.ts";
import { makeSchema } from "./support/schema.ts";
import { parseSse } from "./support/stream.ts";

const INTERVAL = 30_000;
const HEARTBEAT = ":\n\n";

/** A subscription source the test drives: each next() waits until the test settles it. */
const controlledSource = () => {
  let inFlight = 0;
  let maxInFlight = 0;
  let calls = 0;
  const pending: Array<PromiseWithResolvers<IteratorResult<number, undefined>>> = [];
  const iterator: AsyncIterableIterator<number> = {
    next: () => {
      calls += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const pull = Promise.withResolvers<IteratorResult<number, undefined>>();
      pending.push(pull);
      return pull.promise.finally(() => {
        inFlight -= 1;
      });
    },
    return: () => Promise.resolve({ done: true, value: undefined }),
    [Symbol.asyncIterator]() {
      return this;
    },
  };
  const take = (): PromiseWithResolvers<IteratorResult<number, undefined>> => {
    const pull = pending.shift();
    if (pull === undefined) {
      throw new Error("No next() is pending.");
    }
    return pull;
  };
  return {
    iterator,
    emit: (value: number) => {
      take().resolve({ done: false, value });
    },
    end: () => {
      take().resolve({ done: true, value: undefined });
    },
    fail: (error: Error) => {
      take().reject(error);
    },
    pendingCount: () => pending.length,
    stats: () => ({ calls, inFlight, maxInFlight }),
  };
};

type Source = ReturnType<typeof controlledSource>;

/** A server whose one subscription reads `source`, with the given heartbeat option. */
const serverFor = (source: Source, sseHeartbeatMs?: number | false) => {
  const schema = makeSchema("type Query { hello: String } type Subscription { ticks: Int }", {
    Subscription: { ticks: (payload: number) => payload },
  });
  const ticks = schema.getSubscriptionType()?.getFields()["ticks"];
  if (ticks !== undefined) {
    ticks.subscribe = () => source.iterator;
  }
  return sseHeartbeatMs === undefined
    ? createServer({ schema })
    : createServer({ schema, sseHeartbeatMs });
};

/** The subscription's body, read chunk by chunk. */
const subscribe = async (source: Source, sseHeartbeatMs?: number | false) => {
  const response = await serverFor(source, sseHeartbeatMs).handle(
    post({ query: "subscription { ticks }" }, { accept: "text/event-stream" }),
  );
  if (response.body === null) {
    throw new Error("No body.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  /** Starts a read; `state()` says whether it has settled, and with what. */
  const read = () => {
    let settled: { readonly text: string | undefined } | undefined;
    const promise = reader.read().then((chunk) => {
      settled = { text: chunk.done ? undefined : decoder.decode(chunk.value) };
      return settled.text;
    });
    return { promise, state: () => settled };
  };
  return { response, reader, read };
};

/** Lets the stream's promise chains run (microtasks and immediates), with timers held. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) {
    await flush();
  }
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the SSE heartbeat", () => {
  it("sends an idle stream's waiting reader a comment line per interval, and none before", async () => {
    const source = controlledSource();
    const { read } = await subscribe(source);
    for (let beat = 0; beat < 3; beat += 1) {
      const waiting = read();
      await settle();
      vi.advanceTimersByTime(INTERVAL - 1);
      await settle();
      expect(waiting.state()).toBeUndefined();
      vi.advanceTimersByTime(1);
      expect(await waiting.promise).toBe(HEARTBEAT);
    }
    // One next() all along: it is still the one pending.
    expect(source.stats()).toEqual({ calls: 1, inFlight: 1, maxInFlight: 1 });
    // The event still arrives when the source has it.
    const event = read();
    await settle();
    source.emit(7);
    expect(parseSse((await event.promise) ?? "")).toEqual([
      { event: "next", data: '{"data":{"ticks":7}}' },
    ]);
  });

  it("sends a busy stream none: each event comes before an interval passes", async () => {
    const source = controlledSource();
    const { read } = await subscribe(source);
    const chunks: Array<string | undefined> = [];
    for (let event = 0; event < 6; event += 1) {
      const waiting = read();
      await settle();
      vi.advanceTimersByTime(INTERVAL - 1);
      source.emit(event);
      chunks.push(await waiting.promise);
    }
    expect(chunks.every((chunk) => chunk?.startsWith("event: next\n") === true)).toBe(true);
    expect(chunks).not.toContain(HEARTBEAT);
  });

  it("queues nothing for a reader that stops reading, and starts again when it reads", async () => {
    const source = controlledSource();
    const { read } = await subscribe(source);
    const first = read();
    await settle();
    vi.advanceTimersByTime(INTERVAL);
    expect(await first.promise).toBe(HEARTBEAT);
    await settle();
    // Stopped: no pull, so no timer runs, and nothing is queued however long it waits.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(INTERVAL * 10);
    await settle();
    const resumed = read();
    await settle();
    expect(resumed.state()).toBeUndefined();
    // Reading again starts a full interval.
    vi.advanceTimersByTime(INTERVAL - 1);
    await settle();
    expect(resumed.state()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(await resumed.promise).toBe(HEARTBEAT);
    expect(source.stats().maxInFlight).toBe(1);
  });

  it("an event that arrives while the reader is stopped is kept for its next read", async () => {
    const source = controlledSource();
    const { read } = await subscribe(source);
    const first = read();
    await settle();
    vi.advanceTimersByTime(INTERVAL);
    expect(await first.promise).toBe(HEARTBEAT);
    source.emit(3);
    await settle();
    expect(source.stats()).toEqual({ calls: 1, inFlight: 0, maxInFlight: 1 });
    expect(parseSse((await read().promise) ?? "")).toEqual([
      { event: "next", data: '{"data":{"ticks":3}}' },
    ]);
  });

  it("a source that rejects after a heartbeat, while the reader is paused, raises no unhandled rejection; the reader gets the error", async () => {
    const unhandled: Array<unknown> = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", onUnhandled);
    });
    const source = controlledSource();
    const { read } = await subscribe(source);
    for (let beat = 0; beat < 3; beat += 1) {
      const waiting = read();
      await settle();
      vi.advanceTimersByTime(INTERVAL);
      expect(await waiting.promise).toBe(HEARTBEAT);
    }
    // Paused: the source fails.
    source.fail(new Error("source failed"));
    await settle();
    // Let a whole turn pass with real immediates: an unhandled rejection is reported by then.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(unhandled).toEqual([]);
    const text = (await read().promise) ?? "";
    expect(parseSse(text)).toEqual([
      { event: "next", data: '{"errors":[{"message":"source failed"}]}' },
      { event: "complete", data: "" },
    ]);
    expect(source.stats().maxInFlight).toBe(1);
  });

  it("never has two next() calls in flight, across heartbeats and events", async () => {
    const source = controlledSource();
    const { read } = await subscribe(source);
    for (let round = 0; round < 4; round += 1) {
      for (let beat = 0; beat < 2; beat += 1) {
        const waiting = read();
        await settle();
        vi.advanceTimersByTime(INTERVAL);
        expect(await waiting.promise).toBe(HEARTBEAT);
        expect(source.pendingCount()).toBe(1);
      }
      const event = read();
      await settle();
      source.emit(round);
      expect(await event.promise).toContain("event: next");
    }
    // One next() per event, each started by a read (nobody reads after the last event).
    expect(source.stats()).toEqual({ calls: 4, inFlight: 0, maxInFlight: 1 });
  });

  it("sends none once the stream has ended", async () => {
    const source = controlledSource();
    const { read } = await subscribe(source);
    const waiting = read();
    await settle();
    vi.advanceTimersByTime(INTERVAL / 2);
    source.end();
    expect(await waiting.promise).toBe("event: complete\ndata:\n\n");
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(INTERVAL * 3);
    expect(await read().promise).toBeUndefined();
  });

  it("sends none once the reader cancelled, and clears the timer at once", async () => {
    const source = controlledSource();
    const { read, reader } = await subscribe(source);
    const waiting = read();
    await settle();
    expect(vi.getTimerCount()).toBe(1);
    await reader.cancel();
    expect(await waiting.promise).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(INTERVAL * 3);
    await settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends none once the client left (the request aborted)", async () => {
    const source = controlledSource();
    const controller = new AbortController();
    const response = await serverFor(source).handle(
      post(
        { query: "subscription { ticks }" },
        { accept: "text/event-stream", signal: controller.signal },
      ),
    );
    const reader = response.body?.getReader();
    const waiting = reader?.read();
    await settle();
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    expect((await waiting)?.done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("follows sseHeartbeatMs, and false turns it off", async () => {
    const custom = await subscribe(controlledSource(), 1000);
    const beat = custom.read();
    await settle();
    vi.advanceTimersByTime(1000);
    expect(await beat.promise).toBe(HEARTBEAT);

    const off = await subscribe(controlledSource(), false);
    const waiting = off.read();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(INTERVAL * 10);
    await settle();
    expect(waiting.state()).toBeUndefined();
    await off.reader.cancel();
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, null, true])(
    "refuses sseHeartbeatMs %s with a RangeError",
    (value) => {
      expect(() =>
        createServer({
          schema: makeSchema("type Query { hello: String }"),
          // @ts-expect-error -- a JavaScript caller's value.
          sseHeartbeatMs: value,
        }),
      ).toThrow(RangeError);
    },
  );

  it("gives multipart/mixed none (its framing has no comment)", async () => {
    const schema = makeSchema("type Query { slow: String }", {
      Query: { slow: () => new Promise(() => {}) },
    });
    const { incremental } = await import("../src/index.ts");
    const server = createServer({ schema, plugins: [incremental()] });
    const response = await server.handle(
      post({ query: "{ ... @defer { slow } }" }, { accept: "multipart/mixed" }),
    );
    const reader = response.body?.getReader();
    expect((await reader?.read())?.done).toBe(false);
    void reader?.read();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    await reader?.cancel();
  });
});
