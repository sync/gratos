#!/usr/bin/env node
// The `gratos` CLI (docs/plan.html M3), on effect/cli.
//
//   gratos [--tsconfig <path>]          writes the schema files that are out of date
//   gratos --check [--tsconfig <path>]  writes nothing; exits 1 if a file is out of date
//   gratos --version (-v, or upstream Grats' -V)
//   gratos dev [--tsconfig <path>] [--restart] <entry>
//                                       runs the app, regenerating and reloading it on each save
//                                       (src/devSupervisor.ts, loaded only for this command)
//
// Without --tsconfig it uses the nearest tsconfig.json from the current directory. Node runs
// this file from source (type stripping); it loads the TypeScript 7 facade only, never the
// TypeScript 5.9.2 baseline.
import { runMain } from "@effect/platform-node/NodeRuntime";
import { layer as NodeServicesLayer } from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, CliConfig, Command, Flag, GlobalFlag } from "effect/cli";

import packageJson from "../package.json" with { type: "json" };

import { check, errorText, findTsconfig, generate, resultLines } from "./generate.ts";
import type { GenerateResult, GratsError } from "./generate.ts";

const PackageJson = Schema.Struct({ version: Schema.String });
const { version } = Schema.decodeUnknownSync(PackageJson)(packageJson);

/**
 * effect/cli's built-in `--version` (alias `-v`), also accepting `-V`: upstream Grats' CLI
 * (commander) documents `-V, --version`. Every other built-in is kept as it is.
 */
const versionFlag = {
  ...GlobalFlag.Version,
  flag: GlobalFlag.Version.flag.pipe(Flag.withAlias("V")),
} satisfies GlobalFlag.Action<boolean>;
const cliConfig = CliConfig.layer({
  builtIns: GlobalFlag.BuiltIns.map((flag) => (flag === GlobalFlag.Version ? versionFlag : flag)),
});

const reportFiles = (result: GenerateResult, checked: boolean) =>
  Effect.forEach(resultLines(result, checked), (line) => Console.error(line), { discard: true });

const reportError = (error: GratsError) => Console.error(errorText(error));

const tsconfigFlag = Flag.String("tsconfig").pipe(
  Flag.withDescription(
    "Path to tsconfig.json. Defaults to the nearest tsconfig.json from the current directory.",
  ),
  Flag.optional,
);

const dev = Command.make(
  "dev",
  {
    tsconfig: tsconfigFlag,
    restart: Flag.Boolean("restart").pipe(
      Flag.withDescription(
        "Restart the app on every save instead of reloading it in the same process.",
      ),
      Flag.withDefault(false),
    ),
    entry: Argument.withDescription(
      Argument.String("entry"),
      "The app's entry, run with node (for example src/server.ts).",
    ),
  },
  Effect.fnUntraced(function* ({ tsconfig, restart, entry }) {
    const configPath = Option.isSome(tsconfig)
      ? tsconfig.value
      : yield* findTsconfig(process.cwd());
    const supervisor = yield* Effect.promise(() => import("./devSupervisor.ts"));
    // Runs until the CLI is interrupted (SIGINT, SIGTERM), which stops the app first, also
    // during the boot: only creating it (watching) is uninterruptible.
    yield* Effect.acquireUseRelease(
      Effect.sync(() => supervisor.createDev({ tsconfig: configPath, entry, restart })),
      (dev) => Effect.promise(() => dev.boot()).pipe(Effect.andThen(Effect.never)),
      (dev) => Effect.promise(() => dev.stop()),
    );
  }, Effect.tapError(reportError)),
).pipe(
  Command.withDescription(
    "Run the app, regenerating the schema and reloading the app in the same process on each save.",
  ),
);

const gratos = Command.make(
  "gratos",
  {
    tsconfig: tsconfigFlag,
    check: Flag.Boolean("check").pipe(
      Flag.withDescription(
        "Write nothing; exit with status 1 if a generated file is missing or out of date.",
      ),
      Flag.withDefault(false),
    ),
  },
  Effect.fnUntraced(
    function* ({ tsconfig, check: checkOnly }) {
      const configPath = Option.isSome(tsconfig)
        ? tsconfig.value
        : yield* findTsconfig(process.cwd());
      const result = yield* checkOnly ? check(configPath) : generate(configPath);
      yield* reportFiles(result, checkOnly);
    },
    Effect.scoped,
    Effect.tapError(reportError),
  ),
).pipe(
  Command.withDescription("Generate a GraphQL schema from your TypeScript project."),
  Command.withSubcommands([dev]),
);

Command.run(gratos, { version }).pipe(
  Effect.tapDefect((defect) => Console.error("Gratos: unexpected error", defect)),
  Effect.provide([NodeServicesLayer, cliConfig]),
  runMain({ disableErrorReporting: true }),
);
