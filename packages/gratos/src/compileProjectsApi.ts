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
 *
 * Its own writes are seen by the projects after them (it starts new sessions then). Nothing else
 * should create or delete a project's source files while it runs: a session is reused across
 * projects, and on TypeScript 7.0 it did not list their directories again, so the result could
 * then differ from the CLI's (TypeScript 7.1 lists them again).
 */
export declare const runProjects: (
  tsconfigs: ReadonlyArray<string>,
  options: { readonly check: boolean },
) => Promise<ReadonlyArray<ProjectRun>>;
