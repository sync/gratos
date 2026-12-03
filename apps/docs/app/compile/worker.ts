// The compile playground's worker (docs/plan.html "A compile playground", P1). It is the entry of
// the compiler bundle (compiler.vite.config.ts writes it to compiler.js): in a worker it answers
// each message ({ id, files, config? }) with { id, result }, or { id, error } if the compile threw; a
// message of any other shape gets no answer. Once loaded, it posts { ready: true }. It also
// exports `compile`, which test/compiler.test.ts calls on the bundle itself; compiler.d.ts
// declares it for the typecheck.
import { Result, Schema } from "effect";
import { compileSource } from "gratos/compile";
import type { CompileResult } from "gratos/compile";
import types from "gratos/compile/Types.ts?raw";

/** Compiles `files` with the playground's config (Gratos' defaults), or `config` when given. */
export const compile = (files: Readonly<Record<string, string>>, config?: unknown): CompileResult =>
  compileSource({ files, config, types });

/**
 * A message from the page: an id, to match the answer, the sources, and the `gratos` config, if
 * not the defaults (compileSource decodes it as the CLI does a tsconfig's).
 */
const Request = Schema.Struct({
  id: Schema.Number,
  files: Schema.Record(Schema.String, Schema.String),
  config: Schema.optional(Schema.Unknown),
});
const decodeRequest = Schema.decodeUnknownResult(Request);

// Only in a worker: Node (the test) never gets a listener.
if ("WorkerGlobalScope" in globalThis) {
  self.addEventListener("message", (event: MessageEvent<unknown>) => {
    const request = decodeRequest(event.data);
    if (Result.isFailure(request)) {
      return;
    }
    const { id, files, config } = request.success;
    try {
      self.postMessage({ id, result: compile(files, config) });
    } catch (error) {
      self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
  });
  // Loaded: the page times a compile from here, never the download.
  self.postMessage({ ready: true });
}
