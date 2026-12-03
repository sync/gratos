// effectSchema (docs/plan.html M5, "Wrapper"): wraps every resolve and subscribe of a schema
// once, at startup, so a resolver may return an Effect (and a subscription source a Stream).
// Each return value takes the cheapest path:
// - a plain value is returned after one Effect.isEffect check;
// - an Exit (Effect.succeed, Effect.fail, a guard refusal) is answered at once, with no fiber;
// - an Effect is forked with runForkWith(the request's fork context, from the execution scope
//   effect()'s wrapExecution enters, when the resolver's info.operation is one of the request's
//   bound operations; never from the context value); when pollUnsafe already has its exit (a synchronous Effect),
//   the value is returned with no Promise, else the fiber is tracked in the request scope until
//   it completes (addObserver) and a Promise is returned.
// A thenable (Gratos' async adapters for an async derived context) keeps its fast path, but its
// fulfilled value is classified the same way: an Effect is run, a Stream becomes the
// single-iterator iterable. A subscription source may also be an Effect (or an Exit) of its
// Stream or AsyncIterable: it is run through the same runner, then its value is classified. A
// resolver that returns a tagged-error instance as data counts as an Effect (a Data.TaggedError
// is yieldable): it fails with itself and goes through the mapper.
//
// Semantic non-null: Gratos emits `extensions.gratos.semanticNonNull` instead of assertNonNull for
// an Effect-returning resolve, and the wrapper checks the unwrapped value, raising the same error.
// Stream items are not checked here: the subscription field's own resolve(payload) keeps Gratos'
// assertNonNull, so a null item is one event with an error and the subscription carries on.
import { Context, Effect, Exit, Predicate, Stream } from "effect";
import type { Fiber, Tracer } from "effect";
import { isObjectType } from "graphql";
import type {
  GraphQLField,
  GraphQLFieldResolver,
  GraphQLResolveInfo,
  GraphQLSchema,
} from "graphql";

import { cancelled } from "../core/errors.ts";
import type { PromiseOrValue } from "../core/types.ts";
import { fromCause } from "./errors.ts";
import { OperationType } from "./guard.ts";
import type { FromCauseOptions } from "./errors.ts";
import { currentScope, servicesFor, Starts, stopAnnotation } from "./state.ts";
import type { RequestScope } from "./state.ts";
import { toAsyncIterable } from "./streamIterable.ts";

export type EffectSchemaOptions<E> = FromCauseOptions<E>;

/**
 * The runtime functions the wrapper calls, as one object so a test can spy on them (the "an Exit
 * creates no fiber" check spies on runForkWith). Not part of the public API.
 */
export const internals = {
  runForkWith: Effect.runForkWith,
};

type OperationKind = GraphQLResolveInfo["operation"]["operation"];

/** A scope for resolvers that run with no request scope, carrying only their operation's type. */
const unboundScopeOf = (type: OperationKind): RequestScope => ({
  operations: new Set(),
  context: Context.make(OperationType, type),
  fibers: new Set(),
  starts: new Starts(),
  streams: new Set(),
  interruptOnAbort: false,
  signal: undefined,
  stopped: undefined,
  spanEnded: () => {},
});

const unboundScopes: Readonly<Record<OperationKind, RequestScope>> = {
  query: unboundScopeOf("query"),
  mutation: unboundScopeOf("mutation"),
  subscription: unboundScopeOf("subscription"),
};

/**
 * The fork context of a resolver with no request scope (a server without an effect() plugin,
 * an execution its executor did not bind to the request): no services and no fiber tracking,
 * but the OperationType of the resolver's own operation, so an unbound mutation never gets
 * the query timeout.
 */
const unboundScope = (info: GraphQLResolveInfo): RequestScope =>
  unboundScopes[info.operation.operation];

const isUnbound = (scope: RequestScope): boolean => scope.operations.size === 0;

/** A Promise as graphql-js tells one: an object whose `then` is a function. */
const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  Predicate.hasProperty(value, "then") && Predicate.isFunction(value.then);

const NON_NULL_MESSAGE = "Cannot return null for semantically non-nullable field.";

/** Reads `extensions.gratos.semanticNonNull`, the Gratos marker for an Effect resolve. */
const isSemanticNonNull = (field: GraphQLField<unknown, unknown>): boolean => {
  const gratos: unknown = field.extensions["gratos"];
  return Predicate.hasProperty(gratos, "semanticNonNull") && gratos.semanticNonNull === true;
};

/**
 * The abort signal of the execution a resolver runs in. graphql-jit's info has no
 * `getAbortSignal` (its executions take no signal).
 */
const signalOfExecution = (info: GraphQLResolveInfo): AbortSignal | undefined => {
  const execution: { readonly getAbortSignal?: () => AbortSignal | undefined } = info;
  return execution.getAbortSignal?.();
};

/**
 * Records a fiber about to start in its request scope (see RequestScope.starts), until `done`.
 * An unbound scope tracks nothing.
 */
const beginStart = (scope: RequestScope): { readonly done: () => void } | undefined => {
  if (isUnbound(scope)) {
    return undefined;
  }
  scope.starts.begin();
  return {
    done: () => {
      scope.starts.end();
    },
  };
};

/**
 * Starts tracking a running fiber in its request scope; it removes itself when it completes.
 * `signal` is its execution's (`info.getAbortSignal()`, graphql-js's own for the execution, which
 * graphql-js aborts with the core signal's reason, or by itself once the execution completed):
 * one that is not the core signal interrupts the fiber when it aborts, as the core signal does,
 * with the annotation the reasons give (stopAnnotation). A fiber whose scope has stopped already
 * (its start ran while the client left, the core stopped the execution or the response ended)
 * is interrupted at once, with the stop's annotation.
 */
const track = (
  scope: RequestScope,
  fiber: Fiber.Fiber<unknown, unknown>,
  signal: AbortSignal | undefined,
): void => {
  if (isUnbound(scope)) {
    return;
  }
  scope.fibers.add(fiber);
  fiber.addObserver(() => {
    scope.fibers.delete(fiber);
  });
  if (!scope.interruptOnAbort) {
    return;
  }
  const interrupt = (): void => {
    fiber.interruptUnsafe(undefined, stopAnnotation(scope, signal));
  };
  // Tracked still: an interrupted fiber runs its finalizers before it exits.
  if (scope.stopped !== undefined || signal?.aborted === true) {
    interrupt();
  } else if (signal !== undefined && signal !== scope.signal) {
    signal.addEventListener("abort", interrupt, { once: true });
    fiber.addObserver(() => {
      signal.removeEventListener("abort", interrupt);
    });
  }
};

/** One field's wrapped resolver (or subscribe), with its error mapping and markers. */
const makeRunner = <E>(options: EffectSchemaOptions<E>, spanName: string, nonNull: boolean) => {
  /** A finished Effect's value, or the error it fails with (thrown). */
  const settleExit = (exit: Exit.Exit<unknown, unknown>): PromiseOrValue<unknown> => {
    if (Exit.isSuccess(exit)) {
      if (nonNull && (exit.value === null || exit.value === undefined)) {
        throw new Error(NON_NULL_MESSAGE);
      }
      return exit.value;
    }
    throw fromCause(exit.cause, options);
  };

  const run = (
    effect: Effect.Effect<unknown, unknown, unknown>,
    info: GraphQLResolveInfo,
  ): PromiseOrValue<unknown> => {
    if (Exit.isExit(effect)) {
      return settleExit(effect);
    }
    // The execution scope (effect()'s wrapExecution): a thenable's continuation inherits it.
    const scope = currentScope(info) ?? unboundScope(info);
    if (scope.stopped !== undefined) {
      // The request no longer needs the work (a Promise-wrapped resolver settled after the
      // client left, the core stopped the execution, or the response ended): the Effect is never
      // started, so it opens no span. track() still interrupts a fiber whose own start saw the
      // stop.
      throw cancelled();
    }
    // As Effect.withSpan, keeping the span to report its end time to the request scope.
    let span: Tracer.Span | undefined;
    /** The span ends in the fiber, before its exit is observed. */
    const spanEnded = (): void => {
      if (span?.status._tag === "Ended") {
        scope.spanEnded(span.status.endTime);
      }
    };
    // Registered before the fiber starts: a stop during its synchronous start waits for it.
    const start = beginStart(scope);
    let fiber: Fiber.Fiber<unknown, unknown>;
    let exit: Exit.Exit<unknown, unknown> | undefined;
    try {
      fiber = internals.runForkWith(servicesFor<unknown>(scope.context))(
        // oxlint-disable-next-line react-hooks/rules-of-hooks -- Effect.useSpan is not a React hook.
        Effect.useSpan(spanName, (opened) => {
          span = opened;
          // No stack capture (docs/plan.html "Faster everywhere", S5): it was a fifth of an
          // Effect query's time, and the frame it records is this line's, not the resolver's.
          // The frame keeps the span's name, which a logged defect shows.
          return Effect.withParentSpan(effect, opened, { captureStackTrace: false });
        }),
      );
      exit = fiber.pollUnsafe();
      if (exit === undefined) {
        track(scope, fiber, signalOfExecution(info));
      }
    } finally {
      start?.done();
    }
    if (exit !== undefined) {
      spanEnded();
      return settleExit(exit);
    }
    return new Promise<unknown>((resolve, reject) => {
      fiber.addObserver((done) => {
        spanEnded();
        try {
          resolve(settleExit(done));
        } catch (error) {
          reject(error);
        }
      });
    });
  };

  /** Classifies a resolve's return value. */
  const resolveValue = (value: unknown, info: GraphQLResolveInfo): PromiseOrValue<unknown> => {
    if (Effect.isEffect(value)) {
      return run(value, info);
    }
    if (isThenable(value)) {
      return Promise.resolve(value).then((fulfilled) => resolveValue(fulfilled, info));
    }
    if (nonNull && (value === null || value === undefined)) {
      throw new Error(NON_NULL_MESSAGE);
    }
    return value;
  };

  /**
   * Classifies a subscribe's return value: a Stream becomes the single-iterator iterable; an
   * Effect (an Exit included) is run as a field's is, and what it succeeds with is classified the
   * same way (a Stream, or an AsyncIterable as it is); a thenable's value too.
   */
  const sourceValue = (value: unknown, info: GraphQLResolveInfo): PromiseOrValue<unknown> => {
    if (Stream.isStream(value)) {
      return streamSource(value, currentScope(info) ?? unboundScope(info), options);
    }
    if (Effect.isEffect(value)) {
      const ran = run(value, info);
      return Predicate.isPromise(ran)
        ? ran.then((source) => sourceValue(source, info))
        : sourceValue(ran, info);
    }
    if (isThenable(value)) {
      return Promise.resolve(value).then((fulfilled) => sourceValue(fulfilled, info));
    }
    return value;
  };

  return { resolveValue, sourceValue };
};

/**
 * A Stream as a subscription source (wrapSubscribe): its failures take the same error paths as
 * fields (Stream.catchCause into Stream.die(fromCause)), it runs in the request's fork context
 * (toAsyncIterable, streamIterable.ts), and the iterable is request-local and always returns the
 * same iterator, so `return()` closes the iterator that is being read, and with it the Stream's
 * scope (acquireRelease finalizers). That close interrupts the Stream with the annotation a
 * field resolver's fiber gets (stopAnnotation: ClientAbort once the client left, else
 * RequestEnded), so the Stream sees why it stopped. Nothing runs before the first pull: a source
 * that graphql-js drops (one that settles after the client left, a known graphql 17.1
 * limitation) never acquires anything, so it has nothing to leak.
 */
const streamSource = <A, E, R, F>(
  stream: Stream.Stream<A, E, R>,
  scope: RequestScope,
  options: EffectSchemaOptions<F>,
): AsyncIterable<A> => {
  const iterable = toAsyncIterable(
    stream.pipe(Stream.catchCause((cause) => Stream.die(fromCause(cause, options)))),
    servicesFor<R>(scope.context),
    // An unbound scope has no signal and never stops: its close is upstream's, unannotated.
    () => stopAnnotation(scope, undefined),
  );
  let iterator: AsyncIterator<A> | undefined;
  return {
    [Symbol.asyncIterator]: () => (iterator ??= tracked(iterable[Symbol.asyncIterator](), scope)),
  };
};

/**
 * The Stream's iterator, recording its close in the request scope (`streams`) from its first
 * pull until its Stream's scope has closed: the iterator settles `return()`, `throw()`, a failed
 * pull and the end only once the close has run its finalizers.
 *
 * A pull's synchronous start can close the iterator re-entrantly (a source that aborts the
 * request while it acquires, docs/plan.html F5). Stream.toAsyncIterableWith runs the pull before
 * it knows the pull's fiber, so a close then would close the Stream's scope at once and leave the
 * fiber running, its finalizer not yet registered. So `return()` and `throw()` called while the
 * inner `next()` is on the stack (`starting`) wait for that call to return, and only then close
 * the inner iterator, which interrupts the fiber and waits for its release; meanwhile `next()`
 * pulls nothing more. Any other call goes straight to the inner iterator.
 * (Upstream fact: test/effect/spanOrder.test.ts, "upstream facts".)
 */
export const tracked = <A>(iterator: AsyncIterator<A>, scope: RequestScope): AsyncIterator<A> => {
  if (isUnbound(scope)) {
    return iterator;
  }
  let closing: PromiseWithResolvers<void> | undefined;
  let closed = false;
  /** Set while the inner `next()` call is on the stack. */
  let starting: PromiseWithResolvers<void> | undefined;
  /** Set once a re-entrant `return()` or `throw()` waits for that call to return. */
  let returning = false;
  const open = (): void => {
    if (closing === undefined && !closed) {
      closing = Promise.withResolvers();
      scope.streams.add(closing.promise);
    }
  };
  const close = (): void => {
    closed = true;
    if (closing !== undefined) {
      scope.streams.delete(closing.promise);
      closing.resolve();
    }
  };
  /**
   * The end of the inner `next()` call on the stack, if any (a re-entrant close), marking the
   * iterator as returning; undefined otherwise, so any other close takes no extra microtask.
   */
  const reentered = (): Promise<void> | undefined => {
    if (starting === undefined) {
      return undefined;
    }
    returning = true;
    return starting.promise;
  };
  /** Calls the inner `next()`, marking it as on the stack (the gate is always released). */
  const pull = (): Promise<IteratorResult<A>> => {
    const start = Promise.withResolvers<void>();
    starting = start;
    try {
      return iterator.next();
    } finally {
      if (starting === start) {
        starting = undefined;
      }
      start.resolve();
    }
  };
  return {
    next: async () => {
      if (returning) {
        return { done: true, value: undefined };
      }
      open();
      try {
        const result = await pull();
        if (result.done === true) {
          close();
        }
        return result;
      } catch (error) {
        close();
        throw error;
      }
    },
    return: async (value?: unknown) => {
      try {
        const start = reentered();
        if (start !== undefined) {
          await start;
        }
        return (await iterator.return?.(value)) ?? { done: true, value: undefined };
      } finally {
        close();
      }
    },
    throw: async (error?: unknown) => {
      try {
        const start = reentered();
        if (start !== undefined) {
          await start;
        }
        if (iterator.throw === undefined) {
          throw error;
        }
        return await iterator.throw(error);
      } finally {
        close();
      }
    },
  };
};

/** Wraps one subscribe function. */
export const wrapSubscribe = <TSource, TContext, TArgs, E>(
  subscribe: GraphQLFieldResolver<TSource, TContext, TArgs>,
  options: EffectSchemaOptions<E>,
  spanName = "subscribe",
): GraphQLFieldResolver<TSource, TContext, TArgs> => {
  const { sourceValue } = makeRunner(options, spanName, false);
  return (source, args, ctx, info) => sourceValue(subscribe(source, args, ctx, info), info);
};

/**
 * The resolve and subscribe functions effectSchema made. Tracked by identity, not per schema:
 * two schemas can share their field objects (incremental()'s schema is rebuilt from the app's
 * config, with the same types), and a function already wrapped is never wrapped again.
 */
const wrappedFunctions = new WeakSet<object>();

/** Marks a wrapper effectSchema made, and returns it. */
const wrapped = <F extends object>(fn: F): F => {
  wrappedFunctions.add(fn);
  return fn;
};

/**
 * Wraps every field's `resolve` and `subscribe` in place, once (a function it already wrapped,
 * through this schema or another one that shares the field, is left as it is), and returns the
 * schema. `failure` maps the typed failures `isFailure` accepts (see `FailureMapper`); any other
 * failure is a defect.
 */
export const effectSchema = <E>(
  schema: GraphQLSchema,
  options: EffectSchemaOptions<E>,
): GraphQLSchema => {
  for (const type of Object.values(schema.getTypeMap())) {
    if (!isObjectType(type) || type.name.startsWith("__")) {
      continue;
    }
    for (const field of Object.values(type.getFields())) {
      const spanName = `resolve ${type.name}.${field.name}`;
      const runner = makeRunner(options, spanName, isSemanticNonNull(field));
      // A source's Effect is not checked for null: the marker is about the field's values.
      const sources = makeRunner(options, `subscribe ${type.name}.${field.name}`, false);
      const { resolve, subscribe } = field;
      if (resolve !== undefined && !wrappedFunctions.has(resolve)) {
        field.resolve = wrapped<GraphQLFieldResolver<unknown, unknown>>((source, args, ctx, info) =>
          runner.resolveValue(resolve(source, args, ctx, info), info),
        );
      }
      if (subscribe !== undefined && !wrappedFunctions.has(subscribe)) {
        field.subscribe = wrapped<GraphQLFieldResolver<unknown, unknown>>(
          (source, args, ctx, info) =>
            sources.sourceValue(subscribe(source, args, ctx, info), info),
        );
      }
    }
  }
  return schema;
};
