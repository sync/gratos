// How the core runs a subscription (docs/plan.html M4b). The engine calls the source's resolver,
// reads the source and executes each event, in order. It closes the source once, when the client
// leaves, an event fails or the stream is closed. It says nothing of a cleanup it starts itself, so
// the core watches the source: `return()` settles when the cleanup is over, and fails with it.
import type { Arguments, ResolverField, SubscriptionResult } from "@gqqql/execution";

import { hookPayload } from "./errors.ts";
import type { Frame } from "./info.ts";
import { isPromiseLike } from "./promise.ts";
import type { PromiseOrValue } from "./promise.ts";
import type { GqlResult, SubscriptionEvents } from "./result.ts";
import { engine, readProperty } from "./schema.ts";
import type { EngineRequest, EngineSchema } from "./schema.ts";

/** Receives the cleanup of a source that closes though its subscription never opened. */
export type OnSourceCleanup = (cleanup: Promise<unknown>) => void;

/** An Error is never one, iterable or not: the engine takes a returned one as thrown. */
const isSource = (value: unknown): value is AsyncIterable<unknown> =>
  typeof value === "object" &&
  value !== null &&
  !(value instanceof Error) &&
  Symbol.asyncIterator in value &&
  typeof value[Symbol.asyncIterator] === "function";

/** One subscription: its field once its source is called, and its source's cleanup. */
class Opening {
  readonly #signal: AbortSignal | undefined;
  readonly #onSourceCleanup: OnSourceCleanup | undefined;
  #field: ResolverField | undefined;
  #cleanup: Promise<unknown> | undefined;
  #isRefused = false;

  constructor(signal: AbortSignal | undefined, onSourceCleanup: OnSourceCleanup | undefined) {
    this.#signal = signal;
    this.#onSourceCleanup = onSourceCleanup;
  }

  called(field: ResolverField): void {
    this.#field = field;
  }

  /** The source as the engine reads it. What is no source is the engine's to refuse. */
  // oxlint-disable-next-line quality/no-unknown-returns -- the engine checks what a source gives.
  readonly watched = (source: unknown): unknown =>
    isSource(source)
      ? {
          [Symbol.asyncIterator]: () => {
            const iterator = this.#iteratorOf(source);
            const close = async (): Promise<IteratorResult<unknown>> => {
              await iterator.return?.();
              return { done: true, value: undefined };
            };
            return {
              next: () => iterator.next(),
              return: () => {
                const cleanup = close();
                this.#cleanup = cleanup;
                this.#reportCleanup();
                return cleanup;
              },
            };
          },
        }
      : source;

  /** The core's view of what the engine opened, or refused. */
  readonly adopt = (events: SubscriptionResult): GqlResult | SubscriptionEvents => {
    if ("errors" in events) {
      this.#isRefused = true;
      this.#reportCleanup();
      return this.#refusal(hookPayload(events));
    }
    return {
      events: {
        next: async () => {
          const pulled = await events.next();
          return pulled.done === true
            ? { done: true, value: undefined }
            : { done: false, value: hookPayload(pulled.value) };
        },
        return: async () => {
          await events.return?.();
          await this.#cleanup;
        },
      },
    };
  };

  /** The source's iterator. Once aborted, the engine makes it only to close it. */
  #iteratorOf(source: AsyncIterable<unknown>): AsyncIterator<unknown> {
    try {
      return source[Symbol.asyncIterator]();
    } catch (error) {
      if (this.#signal?.aborted === true) {
        const cleanup = Promise.reject(error);
        // Handled here too: nobody may ask for it.
        cleanup.catch(() => undefined);
        this.#cleanup = cleanup;
        this.#reportCleanup();
      }
      throw error;
    }
  }

  /** No result is left to say whether the cleanup of a refused subscription's source failed. */
  #reportCleanup(): void {
    if (this.#isRefused && this.#cleanup !== undefined) {
      this.#onSourceCleanup?.(this.#cleanup);
    }
  }

  /**
   * Once the source is called, the errors are at its field: the engine leaves their path out. An
   * abort's is about the request. Before that, the engine does not say whether a variable was
   * wrong, which has no path, or the field's argument.
   */
  #refusal(result: GqlResult): GqlResult {
    const path = this.#signal?.aborted === true ? undefined : this.#field?.path();
    return path === undefined
      ? result
      : { ...result, errors: result.errors?.map((error) => ({ path, ...error })) };
  }
}

/** Opens a subscription: its events, or the errors-only result of one that could not start. */
export const subscribe = (
  { subscribeResolvers }: EngineSchema,
  request: EngineRequest,
  onSourceCleanup: OnSourceCleanup | undefined,
): PromiseOrValue<GqlResult | SubscriptionEvents> => {
  const opening = new Opening(request.signal, onSourceCleanup);
  const opened = engine.subscribe<Frame>({
    ...request,
    fallbackSubscribeResolver: (root: unknown, args: Arguments, frame, field: ResolverField) => {
      opening.called(field);
      const resolve = subscribeResolvers[field.coordinate ?? ""] ?? readProperty;
      const source = resolve(root, args, frame, field);
      return isPromiseLike(source)
        ? Promise.resolve(source).then(opening.watched)
        : opening.watched(source);
    },
  });
  return isPromiseLike(opened)
    ? Promise.resolve(opened).then(opening.adopt)
    : opening.adopt(opened);
};
