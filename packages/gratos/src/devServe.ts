// serveDev: the app side of `gratos dev` (docs/plan.html "Faster everywhere", S8). It serves one
// generation of the app after another on the same HTTP server, in the same process.
//
// For each generation N the supervisor announces, serveDev imports the app's entry at
// `?gratos-dev=N` (src/devHooks.ts versions what it imports), calls `layer(module)`, and builds
// that layer in a scope of its own against a stand-in HttpServer, which keeps the handler, the
// middleware and the context the app's own `HttpRouter.serve` hands it. The real server dispatches
// each request to the generation current when it arrived, pinned for the whole request:
// - Effect's own wrapper around a server middleware makes no span (`TracerDisabledWhen` is set
//   to always around the real `serve` call only); inside the pinned generation, the dispatch runs
//   `HttpMiddleware.tracer` once, with the generation's context: its tracer and its
//   `TracerDisabledWhen`, or those inherited from boot, or Effect's defaults.
// - the generation's middleware (the request log) wraps the whole response, sending included.
// A generation that fails (the models, the module, or the layer) answers 500 GRATOS_ERROR on every
// path until the next one.
//
// The previous generation retires as a production shutdown does: its requests get a short grace,
// the rest are interrupted (an SSE subscription, a @defer or @stream body; gratos-server never
// interrupts a mutation's work), then its scope closes (the route's drain, then the services).
// serveDev adds its own finalizer before it calls the real `serve`, so on shutdown the real
// server stops first (stop accepting, the grace, interrupt), and only then are the retirements
// joined and the current generation retired.
//
// This module imports only devApi.ts, src/devProtocol.ts, effect and Node's built-ins: the app
// process never loads TypeScript or the compiler.
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import { HttpMiddleware, HttpServer, HttpServerResponse } from "effect/http";
import type { HttpServerRequest } from "effect/http";

import { GRATOS_ERROR, GratosDevError } from "./devApi.ts";
import type { DevDiagnostic, ServeDevOptions } from "./devApi.ts";
import { isSupervisorMessage, withGeneration, withoutGeneration } from "./devProtocol.ts";
import type { AppMessage, SupervisorMessage } from "./devProtocol.ts";

/**
 * The default dev log, and the fallback when a caller's logger throws. Node's console ignores
 * write errors (a closed stderr pipe, say), where `process.stderr.write` would emit an unhandled
 * EPIPE and end the process.
 * @internal
 */
export const toStderr = (line: string): void => {
  // oxlint-disable-next-line no-console -- the console's write-error handling is the point here.
  console.error(line);
};

/** A caller's logger that never throws: a line it cannot take goes to stderr. */
const safeLog =
  (given: ((line: string) => void) | undefined) =>
  (line: string): void => {
    try {
      (given ?? toStderr)(line);
    } catch {
      toStderr(line);
    }
  };

/**
 * Where Node says a module failed to load: it starts the stack of a syntax error (a type-stripping
 * one included) with `<path or file URL>:<line>`, then the source line and a caret.
 */
const NODE_ERROR_SOURCE = /^((?:file:\/\/)?\/[^\n]*?):(\d+)\n/;

/** The file path in a stack location, or `undefined` for a file URL that does not decode. */
const filePathOf = (where: string): string | undefined => {
  if (!where.startsWith("file:")) {
    return where;
  }
  try {
    return fileURLToPath(where);
  } catch {
    return undefined;
  }
};

/**
 * The app could not be loaded: the error, located in its file when Node says where.
 * @internal
 */
export const loadError = (cause: unknown): GratosDevError => {
  const message = `Gratos could not load the app: ${String(cause)}`;
  const stack = Predicate.isError(cause) ? cause.stack : undefined;
  const [, where, line] = (stack === undefined ? null : NODE_ERROR_SOURCE.exec(stack)) ?? [];
  const file = where === undefined ? undefined : filePathOf(where);
  // The location is best effort: one that cannot be read leaves Node's error as it is.
  const diagnostic: DevDiagnostic =
    file === undefined || line === undefined
      ? { message: String(cause) }
      : { message: String(cause), file: relative(process.cwd(), file), line: Number(line) };
  return new GratosDevError({
    message,
    diagnostics: [diagnostic],
    // The terminal gets Node's own report (with the source line), or the stack.
    formatted: stack === undefined ? message : `${message}\n${stack}`,
  });
};

/** The app's layer failed to build (a service that could not start, say). */
const startError = (cause: Cause.Cause<unknown>): GratosDevError => {
  const formatted = Cause.pretty(cause);
  const reason = String(Cause.squash(cause));
  return new GratosDevError({
    message: `Gratos could not start the app: ${reason}`,
    diagnostics: [{ message: reason }],
    formatted: `Gratos could not start the app:\n${formatted}`,
  });
};

/** A handler as a server's `serve` takes it. */
type Handler = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  unknown,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

/**
 * A server middleware, applied: it wraps the whole response, sending included. Typed precisely,
 * where HttpMiddleware's result is `any`.
 */
type Middleware = (responded: Handler) => Handler;

/** What a generation serves. */
type Generation =
  | {
      readonly kind: "app";
      readonly number: number;
      readonly handler: Handler;
      readonly middleware: Middleware | undefined;
      readonly context: Context.Context<never>;
      readonly scope: Scope.Closeable;
      /** The requests still running on it, until their request scope closes. */
      readonly requests: Set<Fiber.Fiber<unknown, unknown>>;
    }
  | { readonly kind: "error"; readonly number: number; readonly error: GratosDevError };

/**
 * How long a retiring generation's requests may finish before they are interrupted: 100 ms, as
 * the dev `gracefulShutdownTimeout`. GRATOS_DEV_TEST_GRACE_MS changes it, for tests only.
 */
const RETIRE_GRACE_MS = Number(process.env["GRATOS_DEV_TEST_GRACE_MS"] ?? "100");

/**
 * The generation a request was pinned to, in its own context: a middleware that replaces the
 * request (`request.modify`) keeps it.
 */
class Pinned extends Context.Service<Pinned, Generation>()("gratos/dev/Pinned") {}

/** The handler the real server runs: the pinned generation's. */
const dispatchHandler: Handler = Effect.withFiber((fiber) => {
  const generation = Context.getOrUndefined(fiber.context, Pinned);
  if (generation === undefined || generation.kind === "error") {
    const error =
      generation?.error ??
      new GratosDevError({
        message: "Gratos: the app is not serving yet.",
        diagnostics: [{ message: "The app is not serving yet." }],
        formatted: "Gratos: the app is not serving yet.",
      });
    return Effect.sync(() => HttpServerResponse.fromWeb(error.response()));
  }
  return generation.handler;
});

const send = (message: AppMessage): void => {
  process.send?.(message);
};

/** The supervisor is gone: stop as on Ctrl-C, so the app's finalizers run. */
const onDisconnect = (): void => {
  process.kill(process.pid, "SIGTERM");
};

/** Implementation of serveDev (declared in src/devApi.ts). */
export const serveDev = <M, A, E, R>(
  options: ServeDevOptions<M, A, E, R>,
): Layer.Layer<never, never, HttpServer.HttpServer | Exclude<R, HttpServer.HttpServer>> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      if (process.send === undefined) {
        return yield* Effect.die(
          new Error(
            "Gratos: serveDev runs under `gratos dev`, which gives the app its generations. Start the app with `gratos dev --tsconfig <path> <entry>`.",
          ),
        );
      }
      const log = safeLog(options.log);
      const real = yield* HttpServer.HttpServer;
      // What the app's layer needs, besides the server: provided at boot, around serveDev.
      const boot = yield* Effect.context<Exclude<R, HttpServer.HttpServer>>();
      const app = typeof options.app === "string" ? options.app : options.app.href;

      let current: Generation | undefined;
      const retiring = new Set<Fiber.Fiber<void>>();

      /** Builds generation `number` against a stand-in server; never fails. */
      const build = (number: number): Effect.Effect<Generation> =>
        Effect.gen(function* () {
          // An `app` that is not a URL fails like a module that does not load: GRATOS_ERROR.
          const loaded = yield* Effect.try({
            // Only the generation is added, as text: the app's own query keeps its bytes.
            try: () => withGeneration(withoutGeneration(new URL(app).href), String(number)),
            catch: loadError,
          }).pipe(
            Effect.flatMap((href) =>
              Effect.tryPromise({ try: (): Promise<M> => import(href), catch: loadError }),
            ),
            Effect.flatMap((module) =>
              Effect.try({ try: () => options.layer(module), catch: loadError }),
            ),
            Effect.result,
          );
          if (loaded._tag === "Failure") {
            return { kind: "error", number, error: loaded.failure } as const;
          }
          let served:
            | {
                readonly handler: Handler;
                readonly middleware: Middleware | undefined;
                readonly context: Context.Context<never>;
              }
            | undefined;
          const standIn = HttpServer.make({
            address: real.address,
            serve: (handler, middleware) =>
              Effect.contextWith((context: Context.Context<never>) => {
                served = {
                  handler,
                  middleware,
                  // A request's finalizers belong on its own scope, and the app serves on the
                  // real server only through serveDev.
                  context: Context.omit(Scope.Scope, HttpServer.HttpServer)(context),
                };
                return Effect.void;
              }),
          });
          const scope = yield* Scope.make();
          const exit = yield* Layer.buildWithScope(
            Layer.provide(loaded.success, Layer.succeed(HttpServer.HttpServer)(standIn)),
            scope,
          ).pipe(
            Effect.provideContext(boot),
            // Interrupted mid-build (a shutdown): what was acquired is released.
            Effect.onInterrupt(() => Effect.ignore(Scope.close(scope, Exit.void))),
            Effect.exit,
          );
          if (Exit.isFailure(exit) || served === undefined) {
            // What the layer had acquired is released; a release that fails is reported with the
            // rest, and never stops the reloads.
            const closed = yield* Effect.exit(Scope.close(scope, Exit.void));
            const failure = Exit.isFailure(exit)
              ? exit.cause
              : Exit.isFailure(closed)
                ? closed.cause
                : undefined;
            const error =
              failure === undefined
                ? new GratosDevError({
                    message: "Gratos could not start the app: its layer serves nothing.",
                    diagnostics: [{ message: "The app's layer serves nothing." }],
                    formatted:
                      "Gratos could not start the app: its layer serves nothing (no HttpServer.serve, HttpRouter.serve or similar).",
                  })
                : startError(failure);
            return { kind: "error", number, error } as const;
          }
          return {
            kind: "app",
            number,
            handler: served.handler,
            middleware: served.middleware,
            context: served.context,
            scope,
            requests: new Set(),
          } as const;
        });

      /** Retires a generation that no longer receives requests, as a shutdown would. */
      const retire = (generation: Generation | undefined, graceMs: number): Effect.Effect<void> =>
        generation === undefined || generation.kind === "error"
          ? Effect.void
          : Effect.gen(function* () {
              if (graceMs > 0 && generation.requests.size > 0) {
                yield* Effect.sleep(graceMs);
              }
              yield* Fiber.interruptAll([...generation.requests]);
              yield* Scope.close(generation.scope, Exit.void);
            });

      /** Makes `next` current, retires the previous generation in the background. */
      const switchTo = (next: Generation): Effect.Effect<void> =>
        Effect.gen(function* () {
          const previous = current;
          current = next;
          if (previous !== undefined) {
            const fiber = yield* Effect.forkDetach(retire(previous, RETIRE_GRACE_MS));
            retiring.add(fiber);
            fiber.addObserver((exit) => {
              retiring.delete(fiber);
              if (Exit.isFailure(exit)) {
                log(`Gratos: a generation failed to release:\n${Cause.pretty(exit.cause)}`);
              }
            });
          }
        });

      // Only the build can be interrupted: a generation built is always made current (and later
      // retired), never dropped with its scope open.
      const apply = (message: SupervisorMessage, acknowledge = true): Effect.Effect<void> =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const next: Generation =
              message.error === undefined
                ? yield* restore(build(message.generation))
                : {
                    kind: "error",
                    number: message.generation,
                    error: new GratosDevError(message.error),
                  };
            if (next.kind === "error" && message.error === undefined) {
              // The supervisor printed its own errors; the app prints the ones it found.
              log(next.error.formatted);
              log(`Gratos: every request answers 500 ${GRATOS_ERROR} until the next good save.`);
            }
            yield* switchTo(next);
            if (acknowledge) {
              send({ type: "gratos-dev:applied", generation: message.generation });
            }
          }),
        );

      // Generations arrive over IPC; the channel closing means the supervisor is gone.
      const messages = yield* Queue.unbounded<SupervisorMessage>();
      const onMessage = (message: unknown) => {
        if (isSupervisorMessage(message)) {
          Queue.offerUnsafe(messages, message);
        }
      };
      process.on("message", onMessage);
      process.once("disconnect", onDisconnect);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          process.off("message", onMessage);
          process.off("disconnect", onDisconnect);
        }),
      );

      // Added before the real `serve`, so it runs after the real server has stopped.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          // Every retirement still running ends first (each logs its own failure); the current
          // generation is released whatever happened to the earlier ones.
          // A snapshot: a retirement removes itself from the set when it ends.
          // oxlint-disable-next-line unicorn/no-useless-spread
          for (const fiber of [...retiring]) {
            yield* Fiber.await(fiber);
          }
          const last = current;
          current = undefined;
          const exit = yield* Effect.exit(retire(last, 0));
          if (Exit.isFailure(exit)) {
            log(`Gratos: the app failed to release:\n${Cause.pretty(exit.cause)}`);
          }
        }),
      );

      send({ type: "gratos-dev:ready" });
      const first = yield* Queue.take(messages);
      // Acknowledged only once the real server serves it, below.
      yield* apply(first, false);

      /** Pins the current generation, then runs its tracer and middleware around the response. */
      const dispatch: Middleware = (responded) =>
        Effect.withFiber((fiber) => {
          const generation = current;
          if (generation === undefined) {
            return responded;
          }
          const outer = Context.add(
            Context.omit(HttpMiddleware.TracerDisabledWhen)(fiber.context),
            Pinned,
            generation,
          );
          if (generation.kind === "error") {
            return HttpMiddleware.tracer(responded).pipe(Effect.provideContext(outer));
          }
          // Tracked until its request scope closes, which is after the body is sent.
          const requests = generation.requests;
          requests.add(fiber);
          const untrack = Scope.addFinalizer(
            Context.getUnsafe(fiber.context, Scope.Scope),
            Effect.sync(() => {
              requests.delete(fiber);
            }),
          );
          const wrapped =
            generation.middleware === undefined ? responded : generation.middleware(responded);
          return Effect.andThen(
            untrack,
            HttpMiddleware.tracer(wrapped).pipe(
              Effect.provideContext(Context.merge(outer, generation.context)),
            ),
          );
        });

      yield* real
        .serve(dispatchHandler, dispatch)
        .pipe(Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true));
      send({ type: "gratos-dev:applied", generation: first.generation });

      // A generation that fails in a way apply did not foresee is logged: the next one still comes.
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.flatMap(Queue.take(messages), (message) =>
            apply(message).pipe(
              Effect.catchCause((cause) =>
                Effect.sync(() => {
                  log(
                    `Gratos: generation ${String(message.generation)} failed:\n${Cause.pretty(cause)}`,
                  );
                }),
              ),
            ),
          ),
        ),
      );
    }),
  );
