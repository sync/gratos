// The public API of gratos/dev (docs/plan.html M6, and "Faster everywhere", S8), without the
// compiler.
//
// package.json points the `./dev` entry's `types` condition here, and its runtime at src/dev.ts.
// A consumer's typecheck (examples/orders) then never reaches the vendored engine, which only
// typechecks under this package's own tsconfig (its `#typescript` paths mapping and upstream's
// strictness). src/dev.ts implements the functions declared below, and is typechecked against
// these declarations. This module itself imports only `effect`.
import { Data } from "effect";
import type { Effect, FileSystem, Layer, Result } from "effect";
import type { HttpServer } from "effect/http";

/** The `extensions.code` of every error a server answers with while its models do not build. */
export const GRATOS_ERROR = "GRATOS_ERROR";

/** One diagnostic, as a GRATOS_ERROR response carries it. `line` and `column` are 1-based. */
export interface DevDiagnostic {
  readonly message: string;
  /** Relative to the current directory, as the terminal output prints it. */
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

/** The models do not build, or the app (`load`) could not be loaded. */
export class GratosDevError extends Data.TaggedError("GratosDevError")<{
  readonly message: string;
  readonly diagnostics: ReadonlyArray<DevDiagnostic>;
  /** The diagnostics as the terminal shows them: with color and source context. */
  readonly formatted: string;
}> {
  /**
   * A new 500 answer for any request: one GraphQL error with `extensions.code: "GRATOS_ERROR"`
   * and the diagnostics. Each call builds a new Response (a body can be read only once).
   */
  response(): Response {
    const body = {
      errors: [
        {
          message: this.message,
          extensions: { code: GRATOS_ERROR, diagnostics: this.diagnostics },
        },
      ],
    };
    return new Response(JSON.stringify(body), {
      status: 500,
      headers: {
        "content-type": "application/graphql-response+json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
}

export interface DevOptions<M> {
  /** The app's tsconfig.json (the one with the `gratos` key), as a path or a file URL. */
  readonly tsconfig: string | URL;
  /**
   * Imports the generated schema module, once generate() has written it, for example
   * `() => import("./generated/schema.ts")`. Called only when the models build. Import here
   * everything that comes from the watched folders (the app's wiring and services too): a module
   * that fails to load here is a GratosDevError, one imported statically stops the server.
   */
  readonly load: () => Promise<M>;
  /** Where the boot step reports, a line at a time. Default: standard error. */
  readonly log?: ((line: string) => void) | undefined;
}

/**
 * The boot step as an Effect: generate() for `options.tsconfig` (writing only the files whose
 * content changed), then `options.load()`. Every failure, a defect included, is a GratosDevError,
 * so the caller can always start a server.
 */
export declare const devSchema: <M>(
  options: DevOptions<M>,
) => Effect.Effect<M, GratosDevError, FileSystem.FileSystem>;

/**
 * Runs the boot step on Node's file system: the generated schema module, or the GratosDevError
 * a server answers every request with. It never rejects.
 */
export declare const loadSchema: <M>(
  options: DevOptions<M>,
) => Promise<Result.Result<M, GratosDevError>>;

export interface ServeDevOptions<M, A, E, R> {
  /**
   * The app's entry module: the one module that imports the generated schema and the app's
   * wiring, for example `new URL("./app.ts", import.meta.url)`. serveDev imports a new copy of it
   * for each generation. Import it nowhere else in dev (a static import would load the app once,
   * and it would never reload).
   */
  readonly app: string | URL;
  /**
   * The app's layer, from its entry module: the layer a production start serves, which calls
   * `HttpRouter.serve` (or `HttpServer.serve`) itself. Type the parameter with a type import of
   * the entry (`import type { app } from "./app.ts"`, then `(entry: { readonly app: typeof app })`),
   * which type stripping erases.
   */
  readonly layer: (app: M) => Layer.Layer<A, E, R>;
  /** Where serveDev reports, a line at a time. Default: standard error. */
  readonly log?: ((line: string) => void) | undefined;
}

/**
 * Serves the app under `gratos dev`: one generation after another on the same HTTP server, in the
 * same process. Each save that `gratos dev` can reload builds a new copy of the app (its entry
 * module and what it imports, its layer and services), and the requests that arrive from then on
 * go to it; the previous copy retires as a production shutdown does. A generation whose models,
 * module or layer fail answers every request with a 500 GRATOS_ERROR until the next good save.
 *
 * Needs the IPC channel `gratos dev` gives the app: without it, the layer fails with a message
 * that says so. Provide it with the real HttpServer, as the app's own layer would be.
 */
export declare const serveDev: <M, A, E = never, R = never>(
  options: ServeDevOptions<M, A, E, R>,
) => Layer.Layer<never, never, HttpServer.HttpServer | Exclude<R, HttpServer.HttpServer>>;
