// The API of gratos/compile (docs/plan.html "A compile playground", P1), without the compiler.
//
// gratos/compile compiles Gratos sources held in memory, for the docs site's compile playground,
// which runs it in a browser. It is a workspace-only entry: package.json's `exports` has it and
// `publishConfig.exports` does not, and tsconfig.build.json leaves src/compile*.ts out of dist/,
// so the npm package never ships it. Its `types` condition points here, so the site's typecheck
// never reaches the vendored engine (as gratos/dev does with src/devApi.ts); src/compileSource.ts
// implements the function declared below.
//
// It runs only on the `#typescript` facade's TypeScript 5.9.2 pass-through (src/ts/ts5.js), the
// one a browser can run: the site's compiler build and the parity run alias `#typescript` to it.

/** What to compile. */
export interface CompileInput {
  /** File name (relative, such as `models.ts`) to its text. Every file is compiled. */
  readonly files: Readonly<Record<string, string>>;
  /** The `gratos` key of a tsconfig: decoded and checked as the CLI does. Default `{}`. */
  readonly config?: unknown;
  /** The text of gratos' `src/compiler/Types.ts`, which a source imports as `gratos`. */
  readonly types: string;
}

/** A generated file: its path relative to the sources, and its content. */
export interface CompiledFile {
  readonly path: string;
  readonly content: string;
}

/** The generated files, or the message the CLI would print. */
export type CompileResult =
  | {
      readonly _tag: "Compiled";
      readonly files: ReadonlyArray<CompiledFile>;
      /** Warnings, such as an experimental option's. */
      readonly warnings: ReadonlyArray<string>;
    }
  | { readonly _tag: "Failed"; readonly message: string };

/** Compiles `input.files` as the CLI would, in memory. Throws unless TypeScript is 5.9. */
export declare const compileSource: (input: CompileInput) => CompileResult;
