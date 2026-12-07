#!/usr/bin/env node
// The `gratos` CLI (docs/plan.html M3).
//
//   gratos [--tsconfig <path>]          writes the schema files that are out of date
//   gratos --check [--tsconfig <path>]  writes nothing; exits 1 if a file is out of date
//   gratos --version (-v, or upstream Grats' -V)
//   gratos dev [--tsconfig <path>] [--restart] <entry>
//                                       runs the app, regenerating and reloading it on each save
//                                       (src/devSupervisor.ts, loaded only for this command)
//
// Common single-shot invocations (`gratos`, `gratos --check`, `gratos --tsconfig <path>`) run on a
// fast path that skips loading `effect/cli`, `effect/Schema`, and `NodeServicesLayer`, while still
// running through `NodeRuntime.runMain` for identical signal and defect handling. Everything else
// (`--version`, `-v`, `-V`, `dev`, `--help`, `-h`, repeated flags, unknown flags, ambiguous
// arguments, or conflicting colour variables) delegates to `src/cliEffect.ts` (`effect/cli`).

import packageJson from "../package.json" with { type: "json" };

interface FastRun {
  readonly checkOnly: boolean;
  readonly tsconfig: string | undefined;
}

const parseFastArgs = (argv: ReadonlyArray<string>): FastRun | undefined => {
  let checkOnly = false;
  let seenCheck = false;
  let tsconfig: string | undefined;
  let seenTsconfig = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) {
      return undefined;
    }
    if (arg === "--check") {
      if (seenCheck) {
        return undefined;
      }
      seenCheck = true;
      checkOnly = true;
      continue;
    }
    if (arg === "--tsconfig") {
      if (seenTsconfig) {
        return undefined;
      }
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) {
        return undefined;
      }
      seenTsconfig = true;
      tsconfig = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--tsconfig=")) {
      if (seenTsconfig) {
        return undefined;
      }
      const value = arg.slice("--tsconfig=".length);
      if (value.length === 0 || value.startsWith("-")) {
        return undefined;
      }
      seenTsconfig = true;
      tsconfig = value;
      continue;
    }
    return undefined;
  }
  return { checkOnly, tsconfig };
};

// FORCE_COLOR beside NO_COLOR or NODE_DISABLE_COLORS makes Node warn once something asks for the
// terminal's colours, which effect/cli does and the fast path does not: such runs take effect/cli.
const conflictingColorEnv =
  process.env["FORCE_COLOR"] !== undefined &&
  (process.env["NO_COLOR"] !== undefined || process.env["NODE_DISABLE_COLORS"] !== undefined);

const fast = conflictingColorEnv ? undefined : parseFastArgs(process.argv.slice(2));
if (fast === undefined) {
  const { runEffectCli } = await import("./cliEffect.ts");
  runEffectCli(packageJson);
} else {
  const [NodeFileSystem, NodeRuntime, Console, Effect, generateMod] = await Promise.all([
    import("@effect/platform-node/NodeFileSystem"),
    import("@effect/platform-node/NodeRuntime"),
    import("effect/Console"),
    import("effect/Effect"),
    import("./generate.ts"),
  ]);
  const program = Effect.gen(function* () {
    const configPath =
      fast.tsconfig !== undefined ? fast.tsconfig : yield* generateMod.findTsconfig(process.cwd());
    const result = yield* fast.checkOnly
      ? generateMod.check(configPath)
      : generateMod.generate(configPath);
    yield* Effect.forEach(
      generateMod.resultLines(result, fast.checkOnly),
      (line) => Console.error(line),
      { discard: true },
    );
  }).pipe(
    Effect.scoped,
    Effect.tapError((error) => Console.error(generateMod.errorText(error))),
    Effect.tapDefect((defect) => Console.error("Gratos: unexpected error", defect)),
    Effect.provide(NodeFileSystem.layer),
  );
  NodeRuntime.runMain(program, { disableErrorReporting: true });
}
