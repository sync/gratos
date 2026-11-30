# CLI

Gratos' interface is a command-line tool, `gratos`, that extracts your project's GraphQL schema. It aims to be friendly and helpful: expect its error messages to guide you to a solution.

`gratos` reads its [configuration options](/docs/configuration) from your project's `tsconfig.json`. By default, it uses the nearest `tsconfig.json` from the current directory. To use another one, name it with the `--tsconfig` option.

> **TIP:**
> To make Gratos easy to run in your project, see [Workflows](/docs/workflows).

## Build (the default)

`gratos` writes a TypeScript module that exports an executable GraphQL schema, _and_ a `.graphql` file that holds the schema's text. By default, it writes them next to your `tsconfig.json`; to put them elsewhere, [configure](/docs/configuration) it in your `tsconfig.json`. It writes only the files that are out of date, and leaves the others untouched.

To rebuild as you work, restart your app on every change with `node --watch-path`, and boot it through the `gratos/dev` entry, which regenerates the schema first (see [The development loop](/docs/effect#the-development-loop)).

## Check

`gratos --check` writes nothing, and exits with status 1 when a generated file is missing or out of date. Run it in CI (see [Workflows](/docs/workflows#continuous-integration)).

## Options

| Option                        | What it does                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `--tsconfig <path>`           | The `tsconfig.json` to read. Defaults to the nearest one from the current directory |
| `--check`                     | Writes nothing; exits with status 1 if a generated file is missing or out of date |
| `--version`, `-v`, `-V`       | Prints the version                                                              |
| `--help`, `-h`                | Prints the help, which also lists the CLI framework's own flags (`--wizard`, `--completions`, `--log-level`) |

The command's own options, as `gratos` defines them:

```ts file=packages/gratos/src/cli.ts
tsconfig: Flag.String("tsconfig").pipe(
  Flag.withDescription(
    "Path to tsconfig.json. Defaults to the nearest tsconfig.json from the current directory.",
  ),
  Flag.optional,
),
check: Flag.Boolean("check").pipe(
  Flag.withDescription(
    "Write nothing; exit with status 1 if a generated file is missing or out of date.",
  ),
  Flag.withDefault(false),
),
```

Adapted from Grats' [CLI](https://grats.capt.dev/docs/getting-started/cli) page (MIT).
