// The compiler bundle's export (compiler.js, built from worker.ts by compiler.vite.config.ts and
// gitignored), declared so the typecheck passes whether or not the bundle has been built.
import type { CompileResult } from "gratos/compile";

export declare const compile: (
  files: Readonly<Record<string, string>>,
  config?: unknown,
) => CompileResult;
