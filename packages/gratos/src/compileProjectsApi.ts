// The API of gratos/compile/projects (docs/plan.html "Faster everywhere", S2), without the
// compiler. A workspace-only entry, as gratos/compile is (src/compileApi.ts): its `types`
// condition points here, so the docs app's typecheck never reaches the vendored engine;
// src/compileProjects.ts implements the function declared below.

/** One project's run: what `gratos [--check] --tsconfig <tsconfig>` would do and print. */
export interface ProjectRun {
  readonly tsconfig: string;
  /** Whether the CLI would exit with status 1: an error, or (checking) a stale file. */
  readonly failed: boolean;
  /** What the CLI would print, one line per message. */
  readonly output: string;
}

/**
 * Generates (or with `check`, checks) each of `tsconfigs` in turn, in this process, as the CLI
 * would one at a time. A project that fails does not stop the others.
 */
export declare const runProjects: (
  tsconfigs: ReadonlyArray<string>,
  options: { readonly check: boolean },
) => Promise<ReadonlyArray<ProjectRun>>;
