// gratos/compile/projects (its API: src/compileProjectsApi.ts; workspace-only, as gratos/compile:
// tsconfig.build.json excludes src/compile*.ts, publishConfig has no entry for it, and
// scripts/install-test.ts checks that no file of it is packed). It generates or checks several projects one after the other, in this
// process, with the CLI's writes, checks and messages, but one TypeScript 7 session per blanking
// mode for all of them instead of a CLI process each (docs/plan.html "Faster everywhere", S2).
// The docs app checks its samples with it.
//
// A session is reused only across projects with the same blanking mode (fast loading is off for a
// config with `reportTypeScriptTypeErrors`), as each project's own CLI run would choose it. Each
// open after the first invalidates the session's files, as the CLI's single open reads them.
import { layer as NodeServicesLayer } from "@effect/platform-node/NodeServices";
import { Effect, Result, Scope } from "effect";

import type { ProjectRun } from "./compileProjectsApi.ts";
import { checkOn, errorText, generateOn, resultLines } from "./generate.ts";
import type { SessionSource } from "./generate.ts";
import { acquireSession } from "./ts/session.ts";
import type { Session } from "./ts/session.ts";

/**
 * Generates (or with `check`, checks) each of `tsconfigs` in turn, as `gratos [--check]
 * --tsconfig <path>` would. A project that fails does not stop the others.
 */
export const runProjects = (
  tsconfigs: ReadonlyArray<string>,
  options: { readonly check: boolean },
): Promise<ReadonlyArray<ProjectRun>> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        const sessions = new Map<boolean, Session>();
        // One session per blanking mode, made on first use, closed with this scope.
        const shared: SessionSource = (sessionOptions) => {
          const existing = sessions.get(sessionOptions.blankThirdParty);
          return existing === undefined
            ? Scope.provide(scope)(acquireSession(sessionOptions)).pipe(
                Effect.tap((session) =>
                  Effect.sync(() => {
                    sessions.set(sessionOptions.blankThirdParty, session);
                  }),
                ),
              )
            : Effect.succeed(existing);
        };
        const runs: Array<ProjectRun> = [];
        for (const tsconfig of tsconfigs) {
          const run = options.check ? checkOn(tsconfig, shared) : generateOn(tsconfig, shared);
          const result = yield* Effect.result(Effect.scoped(run));
          runs.push(
            Result.isSuccess(result)
              ? {
                  tsconfig,
                  failed: false,
                  output: resultLines(result.success, options.check).join("\n"),
                }
              : { tsconfig, failed: true, output: errorText(result.failure) },
          );
        }
        return runs;
      }),
    ).pipe(Effect.provide(NodeServicesLayer)),
  );
