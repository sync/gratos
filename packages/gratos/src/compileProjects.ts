// gratos/compile/projects (its API: src/compileProjectsApi.ts; workspace-only, as gratos/compile:
// tsconfig.build.json excludes src/compile*.ts, publishConfig has no entry for it, and
// scripts/install-test.ts checks that no file of it is packed). It generates or checks several
// projects one after the other, in this process, with the CLI's writes, checks and messages, but
// one TypeScript 7 session per blanking mode for all of them instead of a CLI process each
// (docs/plan.html "Faster everywhere", S2). The docs app checks its samples with it.
//
// A session is reused only across projects with the same blanking mode (fast loading is off for a
// config with `reportTypeScriptTypeErrors`), as each project's own CLI run would choose it, and
// only while nothing has changed the files it listed. On TypeScript 7.0, tsgo's invalidateAll read
// changed files again but did not list a directory again, so a file one project wrote could go
// unseen by the next; 7.1 lists the include globs again, and the renewal is now a precaution.
// After a project writes a file, or fails (its session may be broken), the next project gets new
// sessions. A check writes nothing, so a run of checks keeps its sessions.
import { layer as NodeServicesLayer } from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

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
        // Per blanking mode: a session, in a scope of its own inside this one.
        const sessions = new Map<
          boolean,
          { readonly session: Session; readonly scope: Scope.Closeable }
        >();
        const shared: SessionSource = (sessionOptions) => {
          const existing = sessions.get(sessionOptions.blankThirdParty);
          if (existing !== undefined) {
            return Effect.succeed(existing.session);
          }
          const own = Scope.forkUnsafe(scope);
          return Scope.provide(own)(acquireSession(sessionOptions)).pipe(
            Effect.tap((session) =>
              Effect.sync(() => {
                sessions.set(sessionOptions.blankThirdParty, { session, scope: own });
              }),
            ),
          );
        };
        /** Closes every session: the next project starts new ones. */
        const closeSessions = Effect.gen(function* () {
          const open = [...sessions.values()];
          sessions.clear();
          for (const { scope: own } of open) {
            yield* Scope.close(own, Exit.void);
          }
        });
        const runs: Array<ProjectRun> = [];
        for (const tsconfig of tsconfigs) {
          const run = options.check ? checkOn(tsconfig, shared) : generateOn(tsconfig, shared);
          // A defect too (a tsgo process that died mid-compile throws): it is this project's
          // failure, as it would be its CLI run's.
          const exit = yield* Effect.exit(Effect.scoped(run));
          if (Exit.isSuccess(exit)) {
            runs.push({
              tsconfig,
              failed: false,
              output: resultLines(exit.value, options.check).join("\n"),
            });
            // generate() wrote the files that were not up to date.
            if (!options.check && exit.value.files.some((file) => !file.upToDate)) {
              yield* closeSessions;
            }
          } else {
            const error = Cause.findErrorOption(exit.cause);
            runs.push({
              tsconfig,
              failed: true,
              output:
                error._tag === "Some"
                  ? errorText(error.value)
                  : `Gratos: unexpected error\n${Cause.pretty(exit.cause)}`,
            });
            yield* closeSessions;
          }
        }
        return runs;
      }),
    ).pipe(Effect.provide(NodeServicesLayer)),
  );
