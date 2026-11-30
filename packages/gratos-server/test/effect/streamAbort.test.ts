// A subscription's Stream sees why it stopped (docs/plan.html D1, the D0 finding): the Effect
// layer closes a Stream source through its iterator's return(), and that close interrupts the
// Stream with the annotation a field resolver's fiber gets: ClientAbort when the client left,
// the internal RequestEnded when the core stopped it. Before D1 the Stream saw a bare interrupt
// (Stream.toAsyncIterableWith interrupts with no annotation).
import { Cause, Effect, Exit, Stream } from "effect";
import type { Scope } from "effect";
import { HttpServerError } from "effect/http";
import { GraphQLError } from "graphql";
import type { GraphQLSchema } from "graphql";
import { describe, expect, it } from "vitest";

import { createServer } from "../../src/index.ts";
import type { Plugin } from "../../src/index.ts";
import { effect, effectSchema } from "../../src/effect/index.ts";
import { RequestEnded } from "../../src/effect/errors.ts";
import { post, waitFor } from "../support/http.ts";
import type { PostOptions } from "../support/http.ts";
import { makeSchema } from "../support/schema.ts";
import { readSse, readUntil } from "../support/stream.ts";

/** The app's typed failures: none here. */
const isFailure = (_error: unknown): _error is never => false;

/** How a Stream ended: success, a failure, or an interrupt and whose annotation. */
type End = "success" | "failure" | "client" | "internal" | "unannotated";

const endOf = (exit: Exit.Exit<unknown, unknown>): End => {
  if (Exit.isSuccess(exit)) {
    return "success";
  }
  const interrupts = exit.cause.reasons.filter(Cause.isInterruptReason);
  if (interrupts.length === 0) {
    return "failure";
  }
  if (interrupts.some((reason) => reason.annotations.has(HttpServerError.ClientAbort.key))) {
    return "client";
  }
  if (interrupts.some((reason) => reason.annotations.has(RequestEnded.key))) {
    return "internal";
  }
  return "unannotated";
};

/** What the Stream and the resource it acquired saw when they ended. */
interface Seen {
  stream: End | undefined;
  release: End | undefined;
  acquired: boolean;
}

/**
 * A subscription whose Stream acquires a resource, emits `events` items, then waits forever
 * (or ends, with `end`), recording how the Stream (Stream.onExit) and the resource's release
 * ended.
 */
const build = (
  options: {
    readonly events?: number;
    readonly end?: boolean;
    readonly plugins?: ReadonlyArray<Plugin>;
    readonly bound?: boolean;
  } = {},
) => {
  const seen: Seen = { stream: undefined, release: undefined, acquired: false };
  const resource: Effect.Effect<void, never, Scope.Scope> = Effect.acquireRelease(
    Effect.sync(() => {
      seen.acquired = true;
    }),
    (_resource, exit) =>
      Effect.sync(() => {
        seen.release = endOf(exit);
      }),
  );
  const items = Stream.range(1, options.events ?? 0);
  const source = Stream.unwrap(
    resource.pipe(Effect.as(options.end === true ? items : Stream.concat(items, Stream.never))),
  ).pipe(
    Stream.onExit((exit) =>
      Effect.sync(() => {
        seen.stream = endOf(exit);
      }),
    ),
  );
  const schema: GraphQLSchema = makeSchema(
    "type Query { a: String } type Subscription { ticks: Int }",
  );
  const ticks = schema.getSubscriptionType()?.getFields()["ticks"];
  if (ticks === undefined) {
    throw new Error("no field");
  }
  ticks.subscribe = () => source;
  ticks.resolve = (payload: number) => payload;
  const server = createServer({
    schema: effectSchema(schema, { failure: () => new GraphQLError("unused"), isFailure }),
    plugins: [...(options.plugins ?? []), ...(options.bound === false ? [] : [effect()])],
    logger: { warn: () => {}, error: () => {} },
  });
  const subscribe = (signal?: AbortSignal) => {
    const options: PostOptions =
      signal === undefined
        ? { accept: "text/event-stream" }
        : { accept: "text/event-stream", signal };
    return server.handle(post({ query: "subscription { ticks }" }, options));
  };
  return { seen, subscribe, server };
};

/** Waits for both ends to be recorded. */
const ended = (seen: Seen) =>
  waitFor(() => seen.stream !== undefined && seen.release !== undefined, "the Stream's end");

describe("a subscription's Stream, when the client leaves", () => {
  it("sees ClientAbort when the body is cancelled while its pull waits", async () => {
    const { seen, subscribe } = build();
    const response = await subscribe();
    const reader = response.body?.getReader();
    const pending = reader?.read();
    await waitFor(() => seen.acquired, "the acquire");
    await reader?.cancel();
    await pending;
    await ended(seen);
    expect(seen).toEqual({ stream: "client", release: "client", acquired: true });
  });

  it("sees ClientAbort when the request's signal aborts while its pull waits", async () => {
    const { seen, subscribe } = build();
    const controller = new AbortController();
    const response = await subscribe(controller.signal);
    const pending = response.body?.getReader().read();
    await waitFor(() => seen.acquired, "the acquire");
    controller.abort();
    await pending;
    await ended(seen);
    expect(seen).toEqual({ stream: "client", release: "client", acquired: true });
  });

  it("sees ClientAbort when the client leaves between pulls (no pull running)", async () => {
    const { seen, subscribe } = build({ events: 1 });
    const response = await subscribe();
    if (response.body === null) {
      throw new Error("no body");
    }
    // The first event is read; nobody reads again, so no pull runs when the client leaves.
    const { text, reader } = await readUntil(response.body, (read) => read.includes("\n\n"));
    expect(readSse(text).payloads).toEqual([{ data: { ticks: 1 } }]);
    await reader.cancel();
    await ended(seen);
    expect(seen).toEqual({ stream: "client", release: "client", acquired: true });
  });
});

describe("a subscription's Stream, stopped by the core", () => {
  it("sees the internal RequestEnded when the stream fails (a throwing result hook)", async () => {
    let results = 0;
    const throwing: Plugin = {
      onResult: () => {
        results += 1;
        if (results > 1) {
          throw new Error("hook failed");
        }
        return undefined;
      },
    };
    const { seen, subscribe } = build({ events: 2, plugins: [throwing] });
    const response = await subscribe();
    await response.text().catch(() => undefined);
    await ended(seen);
    expect(seen).toEqual({ stream: "internal", release: "internal", acquired: true });
  });

  it("sees the internal RequestEnded, not ClientAbort, when control.closeStreams() ends it", async () => {
    const { seen, subscribe, server } = build({ events: 1 });
    const response = await subscribe();
    if (response.body === null) {
      throw new Error("no body");
    }
    const { text, reader } = await readUntil(response.body, (read) => read.includes("\n\n"));
    expect(readSse(text).payloads).toEqual([{ data: { ticks: 1 } }]);
    const pending = reader.read();
    server.control.closeStreams();
    // The body ends cleanly, without event: complete.
    expect((await pending).done).toBe(true);
    await ended(seen);
    expect(seen).toEqual({ stream: "internal", release: "internal", acquired: true });
  });

  it("still sees success when it completes", async () => {
    const { seen, subscribe } = build({ events: 2, end: true });
    const response = await subscribe();
    expect(readSse(await response.text()).names).toEqual(["next", "next", "complete"]);
    await ended(seen);
    expect(seen).toEqual({ stream: "success", release: "success", acquired: true });
  });

  it("keeps upstream's unannotated interrupt without effect() (no request scope)", async () => {
    const { seen, subscribe } = build({ bound: false });
    const response = await subscribe();
    const reader = response.body?.getReader();
    const pending = reader?.read();
    await waitFor(() => seen.acquired, "the acquire");
    await reader?.cancel();
    await pending;
    await ended(seen);
    // Upstream's close: the running pull is interrupted with no annotation, and the scope (the
    // resource's) closes with Exit.void.
    expect(seen).toEqual({ stream: "unannotated", release: "success", acquired: true });
  });
});
