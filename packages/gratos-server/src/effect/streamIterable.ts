// A Stream as an AsyncIterable (docs/plan.html D1, the D0 finding): Stream.toAsyncIterableWith
// of effect 4.1.5, with one change. Closing the iterator (`return()`, which the core calls when
// the request stops the subscription) interrupts the pull still running, and closes the Stream's
// scope, with the annotation `stopped()` gives at that moment: ClientAbort once the client has
// left, RequestEnded once the core stopped the work, as a field resolver's fiber is interrupted.
// Upstream interrupts with no annotation, so a Stream (its Stream.onExit, its acquireRelease)
// saw a bare interrupt where a field resolver sees ClientAbort. With no annotation (a stop the
// request did not make), the close is upstream's: an unannotated interrupt of the running pull,
// and the scope closed with Exit.void.
//
// Everything else is upstream's, re-entrancy included: a pull forks its fiber before it records
// it, so tracked() (schema.ts) still gates a close made during a pull's synchronous start (the
// "upstream facts" test in test/effect/spanOrder.test.ts checks the behaviour this copy keeps).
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
    const runFork = Effect.runForkWith(context);
    const scope = Scope.makeUnsafe();
    let pull: Pull.Pull<ReadonlyArray<A>, E, void, R> | undefined;
    let currentIter: Iterator<A> | undefined;
    let currentFiber: Fiber.Fiber<ReadonlyArray<A>, E | Cause.Done<void>> | undefined;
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
    const closeAndReportError = async (exit: Exit.Exit<unknown, unknown>): Promise<void> => {
      try {
        await close(exit, undefined);
      } catch (error) {
        await runPromise(
          Effect.logError("Suppressed error while closing Stream async iterator", error),
        );
      }
    };
    return {
      async next(): Promise<IteratorResult<A>> {
        if (closePromise) {
          return closePromise;
        }
        if (currentIter) {
          const next = currentIter.next();
          if (next.done !== true) {
            return next;
          }
          currentIter = undefined;
        }
        const fiber = runFork(
          pull ??
            Effect.flatMap(
              Channel.toPullScoped(stream.channel, scope),
              (nextPull: Pull.Pull<ReadonlyArray<A>, E, void, R>) => {
                pull = nextPull;
                return nextPull;
              },
            ),
        );
        currentFiber = fiber;
        const exit = await runPromise(Fiber.await(fiber));
        if (currentFiber === fiber) {
          currentFiber = undefined;
        }
        if (Exit.isSuccess(exit)) {
          currentIter = exit.value[Symbol.iterator]();
          return currentIter.next();
        } else if (Pull.isDoneCause(exit.cause)) {
          return close(Exit.void, undefined);
        }
        if (closePromise && Cause.hasInterruptsOnly(exit.cause)) {
          return closePromise;
        }
        await closeAndReportError(exit);
        throw Cause.squash(exit.cause);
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
