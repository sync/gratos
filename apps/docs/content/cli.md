# CLI

Gratos' interface is a command-line tool, `gratos`, that extracts your project's GraphQL schema. It aims to be friendly and helpful: expect its error messages to guide you to a solution.

`gratos` reads its [configuration options](/docs/configuration) from your project's `tsconfig.json`. By default, it uses the nearest `tsconfig.json` from the current directory. To use another one, name it with the `--tsconfig` option.

> **TIP:**
> To make Gratos easy to run in your project, see [Workflows](/docs/workflows).

## Build (the default)

`gratos` writes a TypeScript module that exports an executable GraphQL schema, _and_ a `.graphql` file that holds the schema's text. By default, it writes them next to your `tsconfig.json`; to put them elsewhere, [configure](/docs/configuration) it in your `tsconfig.json`. It creates the folders that are missing. It writes only the files that are out of date, and leaves the others untouched.

### Watch mode

`gratos` has no `--watch`. To rebuild as you work, run your app with `gratos dev`: it regenerates the schema on each save, on a TypeScript session it keeps warm, and reloads your app in the same process, in well under a second. The example app's `dev` script:

```json file=examples/orders/package.json
"dev": "gratos dev --tsconfig src/tsconfig.json src/server.ts",
```

Each reload starts your app's layer over: open subscriptions end, and caches start empty. [The development loop](/docs/effect#the-development-loop) shows how the app serves under `gratos dev`, and what it answers while the models do not build.

## Dev

`gratos dev [--tsconfig <path>] [--restart] <entry>` runs `<entry>` with Node, with `GRATOS_DEV=1`. It reloads the app in place when a save changes the models, the services or the wiring, and restarts the process when the change is out of a reload's reach: the entry itself, a file it loaded only once, `package.json`. With `--restart`, it restarts the process on every save instead.

## Check

`gratos --check` writes nothing, and exits with status 1 when a generated file is missing or out of date. Run it in CI (see [Workflows](/docs/workflows#continuous-integration)).

## Not in Gratos

- `gratos` has no `--fix`: fix each diagnostic by hand, as its message says (a docblock tag's casing, a deprecated tag).
- `gratos` has no `locate` command: search your code for the type or field, whose GraphQL name is its TypeScript name unless a tag renames it.
- `gratos` has no editor plugin: run `gratos` or `gratos --check` to see its diagnostics.

## Options

| Option                        | What it does                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `--tsconfig <path>`           | The `tsconfig.json` to read. Defaults to the nearest one from the current directory |
| `--check`                     | Writes nothing; exits with status 1 if a generated file is missing or out of date |
| `--version`, `-v`, `-V`       | Prints the version                                                              |
| `dev <entry>`                 | Runs the app, regenerating the schema and reloading the app on each save        |
| `dev --restart <entry>`       | The same, restarting the app's process on every save                           |
| `--help`, `-h`                | Prints the help, which also lists the CLI framework's own flags (`--wizard`, `--completions`, `--log-level`) |

The command's own options, as `gratos` defines them (`gratos dev` takes `--tsconfig` too):

```ts file=packages/gratos/src/cliEffect.ts
const tsconfigFlag = Flag.String("tsconfig").pipe(
  Flag.withDescription(
    "Path to tsconfig.json. Defaults to the nearest tsconfig.json from the current directory.",
  ),
  Flag.optional,
);
```

```ts file=packages/gratos/src/cliEffect.ts
check: Flag.Boolean("check").pipe(
  Flag.withDescription(
    "Write nothing; exit with status 1 if a generated file is missing or out of date.",
  ),
  Flag.withDefault(false),
),
```
