// State shared by the Effect layer's parts (docs/plan.html M5): the route's, keyed by the incoming
// Request, which the core never clones, and the request scope, keyed by the execution a resolver's
// `info` belongs to.
import type { Context, Fiber } from "effect";
import { HttpServerError } from "effect/http";

import { abortKindOfSignal } from "../core/abortReason.ts";
import type { GqlInfo } from "../engine/gratosSchema.ts";
import { executionOf } from "../engine/info.ts";
import type { Execution } from "../engine/info.ts";
import { RequestEnded } from "./errors.ts";

/** What effectRoute records for a request it serves. */
export interface RouteState {
  /** When the request entered the route, in `performance.now()` milliseconds. */
  readonly t0: number;
  /** The route fiber's context, without the request Scope (the fork context's base). */
  readonly context: Context.Context<never>;
  /** Set once the HTTP request's Scope has closed (the transport is done with the response). */
  closed: boolean;
  /** Called once, when the request Scope closes. */
  readonly onClose: Set<() => void>;
}

const routes = new WeakMap<Request, RouteState>();

export const routeOf = (request: Request): RouteState | undefined => routes.get(request);

export const registerRoute = (
  request: Request,
  t0: number,
  context: Context.Context<never>,
): RouteState => {
  const state: RouteState = { t0, context, closed: false, onClose: new Set() };
  routes.set(request, state);
  return state;
};

/** Marks the route's request as closed and runs its close listeners, once. */
export const closeRoute = (state: RouteState): void => {
  if (state.closed) {
    return;
  }
  state.closed = true;
  for (const listener of state.onClose) {
    listener();
  }
  state.onClose.clear();
};

/**
 * The runtime of one request's resolvers: the context they are forked with, and the fibers still
 * running, which a stop interrupts (except a mutation's): the client leaving, the core stopping the
 * execution, or the response ending (docs/plan.html F5).
 */
export interface RequestScope {
  /**
   * Whether it is a request's. A resolver that runs without effect() has a scope of its operation's
   * type only: no services, and no fiber tracking.
   */
  readonly bound: boolean;
  /**
   * The request's fork context, built lazily on the first Effect fork or Stream source in a bound
   * scope (so requests with no Effect resolvers never copy the service map) and cached thereafter.
   */
  context: Context.Context<never> | undefined;
  /** Builds and returns the flattened fork context once for a bound request scope. */
  readonly buildContext: () => Context.Context<never>;
  readonly fibers: Set<Fiber.Fiber<unknown, unknown>>;
  /**
   * The resolver fibers being started: each is counted before runForkWith and until its fiber is
   * tracked (in `fibers`) or has already finished. A stop that comes while a fiber's synchronous
   * start runs (the resolver cancels its own response) counts it, and waits for it.
   */
  readonly starts: Starts;
  /**
   * The closes of the request's Stream sources that were pulled and are not closed yet: each
   * settles once its Stream's scope has closed (its finalizers ran). Its iterator's `return()`,
   * a failed pull or the end of the stream closes it.
   */
  readonly streams: Set<Promise<void>>;
  /**
   * Interrupt fibers on a stop, and close the scope to new work once the response ends (false
   * for a mutation: its fibers always finish).
   */
  readonly interruptOnAbort: boolean;
  /**
   * The core signal (`signalOf(req)`). A fiber whose execution has a signal of its own
   * (graphql-js's, which it aborts once the execution completed) is interrupted when that signal
   * aborts too.
   */
  readonly signal: AbortSignal | undefined;
  /**
   * Set once the request no longer needs its work, to the annotation its fibers are interrupted
   * with: ClientAbort once the client has left, RequestEnded once the core stopped the execution
   * or the response ended. A fiber forked later is interrupted at once with it, and an Effect that
   * arrives later is never started. Never set for a mutation's scope.
   */
  stopped: Context.Context<never> | undefined;
  /**
   * Records a resolver span's end time (Clock nanoseconds): the operation span never ends before
   * it, even when the Clock reads earlier by then (a wall clock set back).
   */
  readonly spanEnded: (endTime: bigint) => void;
}

const scopes = new WeakMap<Execution, RequestScope>();

/** Binds a request scope to the request's execution, before any resolver runs. */
export const bindScope = (execution: Execution, scope: RequestScope): void => {
  scopes.set(execution, scope);
};

export const scopeOf = (execution: Execution): RequestScope | undefined => scopes.get(execution);

/**
 * The request scope of the execution a resolver runs in, if effect() bound one. It comes from the
 * resolver's `info` alone, so a subscription's event, deferred work and a late Promise all find it,
 * and work of another execution (a nested server's, or the same Request used again) never does.
 */
export const currentScope = (info: GqlInfo): RequestScope | undefined => {
  const execution = executionOf(info);
  return execution === undefined ? undefined : scopeOf(execution);
};

/** Returns the scope's fork context, flattening and caching it on first Effect use. */
export const forkContextOf = (scope: RequestScope): Context.Context<never> =>
  (scope.context ??= scope.buildContext());

/**
 * The request's fork context as providing what an app's resolvers require. graphql-js hands the
 * wrapper untyped values; the resolvers were type-checked against the app's services, which the
 * fork context carries (the route's context, or effect()'s `context`).
 */
export function servicesFor<R>(context: Context.Context<never>): Context.Context<R>;
export function servicesFor(context: Context.Context<never>): Context.Context<never> {
  return context;
}

/**
 * The fibers a request scope is starting, as a count (docs/plan.html "Faster everywhere", S5): a
 * field's start costs an increment and a decrement, and a promise exists only while settled()
 * waits for starts to end.
 */
export class Starts {
  #count = 0;
  #idle: PromiseWithResolvers<void> | undefined;

  /** How many fibers are being started. */
  get size(): number {
    return this.#count;
  }

  /** A fiber is about to start. */
  begin(): void {
    this.#count += 1;
  }

  /** A fiber counted by begin() is tracked, or done. */
  end(): void {
    this.#count -= 1;
    if (this.#count === 0 && this.#idle !== undefined) {
      const idle = this.#idle;
      this.#idle = undefined;
      idle.resolve();
    }
  }

  /** Resolves once no fiber is being started (at once when none is). */
  idle(): Promise<void> {
    if (this.#count === 0) {
      return Promise.resolve();
    }
    this.#idle ??= Promise.withResolvers<void>();
    return this.#idle.promise;
  }
}

/** Whether the request still has Effect work: fibers starting or running, or open Streams. */
export const hasWork = (scope: RequestScope): boolean =>
  scope.fibers.size > 0 || scope.starts.size > 0 || scope.streams.size > 0;

/**
 * The annotation a fiber of the request is interrupted with (docs/plan.html F5, "Reasons"):
 * ClientAbort when the client left, else the internal RequestEnded. `execution` is the fiber's
 * execution signal (`info.signal`), if any.
 *
 * The core signal (`signalOf(req)`) is read first, once it has aborted. Its kind is the origin the
 * core recorded on it when it aborted it (abortReason.ts): its own kind for an abort it made,
 * `client` for the client's abort, forwarded with the client's reason whatever that reason is. The
 * reason's own kind is only a fallback, for a signal the core did not make.
 * graphql-js forwards that reason to an execution's signal only while the execution runs: once an
 * incremental result's initial payload is built, it aborts the signal of the deferred work with a
 * reason of its own, the client's leaving included. Otherwise the execution's signal is read, the
 * same way: graphql-js's own abort of an execution it completed (a non-null field's
 * short-circuit) is not the client leaving. Else the scope's
 * stop, once there is one.
 */
export const stopAnnotation = (
  scope: RequestScope,
  execution: AbortSignal | undefined,
): Context.Context<never> | undefined => {
  const core = scope.signal;
  if (core?.aborted === true) {
    const kind = abortKindOfSignal(core);
    return kind === undefined || kind === "client"
      ? HttpServerError.ClientAbort.annotation
      : RequestEnded.annotation;
  }
  if (execution?.aborted === true) {
    return abortKindOfSignal(execution) === "client"
      ? HttpServerError.ClientAbort.annotation
      : RequestEnded.annotation;
  }
  return scope.stopped;
};

/**
 * Resolves once the request's Effect work has settled: every fiber being started is tracked or
 * done, every fiber it tracks has exited (an interrupted one after its finalizers) and every
 * Stream source it pulled has closed. The operation span ends then, after the spans that work
 * still ends.
 */
export const settled = async (scope: RequestScope): Promise<void> => {
  while (hasWork(scope)) {
    const fibers = [...scope.fibers].map(
      (fiber) =>
        new Promise<void>((resolve) => {
          fiber.addObserver(() => {
            resolve();
          });
        }),
    );
    await Promise.all([...fibers, scope.starts.idle(), ...scope.streams]);
  }
};
