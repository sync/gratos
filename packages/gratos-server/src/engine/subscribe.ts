// How the core runs a subscription (docs/plan.html M4b). The engine calls the source's resolver,
// reads the source and executes each event, in order. It closes the source when the client leaves,
// an event fails or the stream is closed, but its caller cannot tell when the source's cleanup is
// over, or that it failed. So the source's iterator is held here: it is closed once, and closing
// the stream waits for that close.
import type { Arguments, ResolverField, SubscriptionResult } from "@dblechoc/gqqql/execution";

import { errorResult, GqlError, hookPayload } from "./errors.ts";
import type { Frame } from "./info.ts";
import { isPromiseLike } from "./promise.ts";
import type { PromiseOrValue } from "./promise.ts";
import type { GqlResult, GqlResultError, SubscriptionEvents } from "./result.ts";
import { engine, readProperty } from "./schema.ts";
import type { EngineRequest, EngineSchema } from "./schema.ts";

/** A subscription's source, whose iterator is made once and closed at most once. */
class Source implements AsyncIterableIterator<unknown> {
  readonly #iterator: AsyncIterator<unknown>;
  #ended = false;
  #closing: Promise<void> | undefined;

  constructor(source: AsyncIterable<unknown>) {
    this.#iterator = source[Symbol.asyncIterator]();
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async next(): Promise<IteratorResult<unknown>> {
    const pulled = await this.#iterator.next();
    this.#ended ||= pulled.done === true;
    return pulled;
  }

  async return(): Promise<IteratorResult<unknown>> {
    await this.close();
    return { done: true, value: undefined };
  }

  /** Closes the source, unless it ended by itself, and settles once its cleanup is over. */
  close(): Promise<void> {
    if (this.#closing === undefined) {
      // Published before the source is called: its `return()` may close the stream again.
      const { promise, resolve } = Promise.withResolvers<void>();
      this.#closing = promise;
      resolve(this.#ended ? undefined : this.#return());
    }
    return this.#closing;
  }

  async #return(): Promise<void> {
    await this.#iterator.return?.();
  }
}

const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> =>
  typeof value === "object" &&
  value !== null &&
  Symbol.asyncIterator in value &&
  typeof value[Symbol.asyncIterator] === "function";

/** `opening`, or an errors-only result once `signal` aborts: a source may take for ever to open. */
const untilAbort = (
  opening: Promise<GqlResult | SubscriptionEvents>,
  signal: AbortSignal | undefined,
): Promise<GqlResult | SubscriptionEvents> => {
  if (signal === undefined) {
    return opening;
  }
  const { promise, resolve, reject } = Promise.withResolvers<GqlResult | SubscriptionEvents>();
  const onAbort = (): void => {
    // The engine closes a source that opens later.
    resolve(errorResult([new GqlError("The subscription was aborted.")]));
  };
  if (signal.aborted) {
    onAbort();
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
  }
  opening.then(resolve, reject).finally(() => {
    signal.removeEventListener("abort", onAbort);
  });
  return promise;
};

/** Opens a subscription: its events, or the errors-only result of one that could not start. */
export const subscribe = (
  { subscribeResolvers }: EngineSchema,
  request: EngineRequest,
): PromiseOrValue<GqlResult | SubscriptionEvents> => {
  let source: Source | undefined;
  let path: GqlResultError["path"];
  const hold = (value: unknown): PromiseOrValue<unknown> => {
    if (isPromiseLike(value)) {
      return value.then(hold);
    }
    return isAsyncIterable(value) ? (source = new Source(value)) : value;
  };
  const opened = engine.subscribe<Frame>({
    ...request,
    fallbackSubscribeResolver: (root: unknown, args: Arguments, frame, field: ResolverField) => {
      path = field.path();
      return hold(
        (subscribeResolvers[field.coordinate ?? ""] ?? readProperty)(root, args, frame, field),
      );
    },
  });
  /** The engine leaves out where a source failed to open: it is the operation's one field. */
  const failure = (result: GqlResult): GqlResult => ({
    ...result,
    errors: result.errors?.map((error) => (path === undefined ? error : { path, ...error })),
  });
  const adopt = (events: SubscriptionResult): GqlResult | SubscriptionEvents =>
    "errors" in events
      ? failure(hookPayload(events))
      : {
          events: {
            next: async () => {
              const pulled = await events.next();
              return pulled.done === true
                ? { done: true, value: undefined }
                : { done: false, value: hookPayload(pulled.value) };
            },
            return: async () => {
              await events.return?.();
              await source?.close();
            },
          },
        };
  return isPromiseLike(opened)
    ? untilAbort(Promise.resolve(opened).then(adopt), request.signal)
    : adopt(opened);
};
