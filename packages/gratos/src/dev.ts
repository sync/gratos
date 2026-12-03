// gratos/dev: the dev loop's entry (docs/plan.html M6, and "Faster everywhere", S8).
//
// serveDev (src/devServe.ts) serves the app under `gratos dev` (src/devSupervisor.ts), which
// regenerates the schema on a warm TypeScript session and reloads the app in the same process;
// `examples/orders`' `pnpm dev` runs it. Importing this entry loads neither TypeScript nor the
// compiler: devSchema and loadSchema load them only when they run.
//
// devSchema and loadSchema are M6's boot step, for an app restarted on every save by
// `node --watch-path`: generate() for the app's tsconfig, writing only the generated files whose
// content changed, then the app's own `load` callback. When the models do not build, loadSchema()
// does not throw: it returns a failed Result whose GratosDevError answers every request with a
// 500 and `extensions.code: "GRATOS_ERROR"` plus the diagnostics, so the server still starts.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { layer as NodeServicesLayer } from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

import { GRATOS_ERROR, GratosDevError } from "./devApi.ts";
import type {
  DevDiagnostic,
  DevOptions,
  ServeDevOptions,
  devSchema as declaredDevSchema,
  loadSchema as declaredLoadSchema,
  serveDev as declaredServeDev,
} from "./devApi.ts";
import { loadError, serveDev as serveDevImplementation, toStderr } from "./devServe.ts";

const pathOf = (tsconfig: string | URL): string =>
  typeof tsconfig === "string" ? resolve(tsconfig) : fileURLToPath(tsconfig);

/** The compiler's side of the boot step, loaded only when it runs (it reaches TypeScript). */
const compiler = Effect.promise(async () => {
  const [generate, errors] = await Promise.all([import("./generate.ts"), import("./devErrors.ts")]);
  return { generate: generate.generate, ...errors };
});

/**
 * The boot step as an Effect: generate() for `options.tsconfig` (writing only the files whose
 * content changed), then `options.load()`. Every failure, a defect included, is a GratosDevError,
 * so the caller can always start a server.
 */
export const devSchema: typeof declaredDevSchema = (options) => {
  const given = options.log ?? toStderr;
  /** The caller's logger; one that throws never fails the boot: the line goes to stderr. */
  const log = (line: string): void => {
    try {
      given(line);
    } catch {
      toStderr(line);
    }
  };
  const started = performance.now();
  const elapsed = () => `${Math.round(performance.now() - started)} ms`;
  return Effect.gen(function* () {
    const { generate, devError } = yield* compiler;
    const result = yield* generate(pathOf(options.tsconfig)).pipe(
      Effect.scoped,
      Effect.mapError(devError),
    );
    for (const line of result.diagnostics) {
      log(line);
    }
    const written = result.files.filter((file) => !file.upToDate).map((file) => file.name);
    const module = yield* Effect.tryPromise({ try: options.load, catch: loadError });
    log(
      written.length > 0
        ? `Gratos: wrote ${written.join(", ")} (${elapsed()}).`
        : `Gratos: the schema is up to date (${elapsed()}).`,
    );
    return module;
  }).pipe(
    // devErrors.ts's unexpectedError, without loading the compiler for it.
    Effect.catchDefect((defect) => {
      const formatted = Cause.pretty(Cause.die(defect));
      return Effect.fail(
        new GratosDevError({
          message: "Gratos failed unexpectedly while building the schema.",
          diagnostics: [{ message: formatted }],
          formatted,
        }),
      );
    }),
    Effect.tapError((error) =>
      Effect.sync(() => {
        log(error.formatted);
        log(
          `Gratos: every request answers 500 ${GRATOS_ERROR} until the next good save (${elapsed()}).`,
        );
      }).pipe(
        // `log` falls back to stderr itself; should stderr fail too, the error is still kept.
        Effect.catchDefect(() => Effect.void),
      ),
    ),
  );
};

/**
 * Runs the boot step on Node's file system: the generated schema module, or the GratosDevError
 * a server answers every request with. It never rejects.
 */
export const loadSchema: typeof declaredLoadSchema = (options) =>
  Effect.runPromise(devSchema(options).pipe(Effect.result, Effect.provide(NodeServicesLayer)));

/** Serves the app under `gratos dev` (see src/devApi.ts). */
export const serveDev: typeof declaredServeDev = serveDevImplementation;

export { GRATOS_ERROR, GratosDevError };
export type { DevDiagnostic, DevOptions, ServeDevOptions };
