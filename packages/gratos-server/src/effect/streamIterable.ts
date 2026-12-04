// A Stream as an AsyncIterable (docs/plan.html D1, the D0 finding): Stream.toAsyncIterableWith
// of effect 4.2.0, with one change. Closing the iterator (`return()`, which the core calls when
// the request stops the subscription) interrupts the pull still running, and closes the Stream's
// scope, with the annotation `stopped()` gives at that moment: ClientAbort once the client has
// left, RequestEnded once the core stopped the work, as a field resolver's fiber is interrupted.
// Upstream interrupts with no annotation, so a Stream (its Stream.onExit, its acquireRelease)
// saw a bare interrupt where a field resolver sees ClientAbort. With no annotation (a stop the
// request did not make), the close is upstream's: an unannotated interrupt of the running pull,
// and the scope closed with Exit.void.
//
// Everything else is upstream's, re-entrancy included: a pull records its fiber before it starts,
// so a close made during a pull's synchronous start interrupts that fiber and waits for its
// release; and a `next()` waits for the one before it to settle. (One difference in timing, for the
// lint's `return await`: a `next()` that returns the close resumes the next queued one once that
// close has settled, where upstream resumes it at once; it returns the same close either way.)
import { Cause, Channel, Effect, Exit, Fiber, Pull, Scope } from "effect";
import type { Stream } from "effect";
import type { Context } from "effect";

export const toAsyncIterable = <A, E, R>(
  stream: Stream.Stream<A, E, R>,
  context: Context.Context<R>,
  stopped: () => Context.Context<never> | undefined,
): AsyncIterable<A> => ({
  [Symbol.asyncIterator]() {
    const runPromise = Effect.runPromiseWith(context);
    const runPromiseExit = Effect.runPromiseExitWith(context);
    const scope = Scope.makeUnsafe();
    let pull: Pull.Pull<ReadonlyArray<A>, E, void, R> | undefined;
    let currentIter: Iterator<A> | undefined;
    let currentFiber: Fiber.Fiber<unknown, unknown> | undefined;
    let reading = false;
    const queuedReads: Array<() => void> = [];
    let closePromise: Promise<IteratorResult<A>> | undefined;
    const close = (
      exit: Exit.Exit<unknown, unknown>,
      annotation: Context.Context<never> | undefined,
    ): Promise<IteratorResult<A>> => {
      if (closePromise) {
        return closePromise;
      }
      const fiber = currentFiber;
      const interrupt =
        fiber === undefined
          ? Effect.void
          : annotation === undefined
            ? Fiber.interrupt(fiber)
            : Effect.suspend(() => {
                fiber.interruptUnsafe(undefined, annotation);
                return Effect.asVoid(Fiber.await(fiber));
              });
      closePromise = runPromise(
        Effect.as(Effect.andThen(interrupt, Scope.close(scope, exit)), {
          done: true,
          value: undefined,
        }),
      );
      return closePromise;
    };
    const closing = (): Promise<IteratorResult<A>> | undefined => closePromise;
    const closeAndReportError = async (exit: Exit.Exit<unknown, unknown>): Promise<void> => {
      try {
        await close(exit, undefined);
      } catch (error) {
        await runPromise(
          Effect.logError("Suppressed error while closing Stream async iterator", error),
        );
      }
    };
    // Records the fiber before it pulls, so a re-entrant close can interrupt it.
    const pullChunk = Effect.withFiber((fiber) => {
      currentFiber = fiber;
      return (
        pull ??
        Effect.flatMap(
          Channel.toPullScoped(stream.channel, scope),
          (nextPull: Pull.Pull<ReadonlyArray<A>, E, void, R>) => {
            pull = nextPull;
            return nextPull;
          },
        )
      );
    });
    return {
      async next(): Promise<IteratorResult<A>> {
        if (reading) {
          await new Promise<void>((resolve) => {
            queuedReads.push(resolve);
          });
        }
        reading = true;
        try {
          if (closePromise) {
            return await closePromise;
          }
          if (currentIter) {
            const next = currentIter.next();
            if (next.done !== true) {
              return next;
            }
            currentIter = undefined;
          }
          const exit = await runPromiseExit(pullChunk);
          currentFiber = undefined;
          if (Exit.isSuccess(exit)) {
            currentIter = exit.value[Symbol.iterator]();
            return currentIter.next();
          } else if (Pull.isDoneCause(exit.cause)) {
            return await close(Exit.void, undefined);
          }
          // A close made during the pull, read through closing(): TypeScript would keep
          // closePromise narrowed from before the await.
          const pending = closing();
          if (pending && Cause.hasInterruptsOnly(exit.cause)) {
            return await pending;
          }
          await closeAndReportError(exit);
          throw Cause.squash(exit.cause);
        } finally {
          const resume = queuedReads.shift();
          if (resume) {
            resume();
          } else {
            reading = false;
          }
        }
      },
      return() {
        const annotation = stopped();
        return close(
          annotation === undefined
            ? Exit.void
            : Exit.failCause(Cause.annotate(Cause.interrupt(), annotation)),
          annotation,
        );
      },
      async throw(error) {
        await closeAndReportError(Exit.die(error));
        throw error;
      },
    };
  },
});
