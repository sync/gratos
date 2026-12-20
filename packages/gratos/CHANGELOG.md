# gratos

## 0.9.0

### Minor Changes

- [#83](https://github.com/sync/gratos/pull/83) [`d75f829`](https://github.com/sync/gratos/commit/d75f829e92ac8b3872aa4a41a6727005e90fdf47) Thanks [@sync](https://github.com/sync)! - The compiler runs on TypeScript 7.1 (`typescript` 7.1.2, still an exact dependency). With `reportTypeScriptTypeErrors` on, TypeScript 7.1's checker and lib files can report errors 7.0.2 did not. The generated files do not change.

## 0.8.2

### Patch Changes

- [#124](https://github.com/sync/gratos/pull/124) [`b98023b`](https://github.com/sync/gratos/commit/b98023bdadc0a5ae91401fd7458eaf5b64d3da1f) Thanks [@sync](https://github.com/sync)! - Tidy the CLI's and the dev loop's Effect code with Effect's lint rules; behaviour is unchanged.

## 0.8.1

### Patch Changes

- [#117](https://github.com/sync/gratos/pull/117) [`8def359`](https://github.com/sync/gratos/commit/8def3592ed5015a7c5b72081edae269edbfa60a2) Thanks [@sync](https://github.com/sync)! - Generate TypeScript schemas faster by printing all statements in one compiler call.

## 0.8.0

No changes in this release.

## 0.7.1

No changes in this release.

## 0.7.0

### Minor Changes

- [#94](https://github.com/sync/gratos/pull/94) [`caf449f`](https://github.com/sync/gratos/commit/caf449f802cfacfc624247d7327a7ecc792d32d8) Thanks [@sync](https://github.com/sync)! - Effect 4.2.1: `effect` and `@effect/platform-node` are now peers at `^4.2.1`.

## 0.6.3

No changes in this release.

## 0.6.2

### Patch Changes

- [#86](https://github.com/sync/gratos/pull/86) [`8ad8398`](https://github.com/sync/gratos/commit/8ad8398c828292eeb1e16a3d663d0997bd2e6521) Thanks [@sync](https://github.com/sync)! - The compiler is faster on a cold `gratos` run (about 1.25x) and on warm rebuilds of large schemas (about 1.4x on a 300-model project). Warm rebuilds of small projects are about the same speed. Generated files, CLI output and config errors are unchanged.

  - Symbol lookups are batched into one TypeScript call.
  - The docblock scan skips code that has no `/**`, the invalid-comment check is linear once its ranges are sorted, and each file's extraction is reused while the file is unchanged.
  - A plain `gratos`, `gratos --check` or `gratos --tsconfig <path>` run skips loading the CLI framework, and a valid config skips loading the config schema. Every other command or flag goes through the CLI framework as before, and an invalid config through the config schema as before.

## 0.6.1

### Patch Changes

- [#84](https://github.com/sync/gratos/pull/84) [`c11a79e`](https://github.com/sync/gratos/commit/c11a79eb5d1d2807c9526a1b5484aa21cf373bf7) Thanks [@sync](https://github.com/sync)! - The package no longer ships upstream Grats' documentation pages under `llm-docs/`. gratos.dev is the Gratos reference, and the package still includes its three Gratos guides in `llm-docs/gratos/` (`effect.md`, `differences.md`, `server.md`). The compiler and the CLI are unchanged.

## 0.6.0

### Minor Changes

- [#78](https://github.com/sync/gratos/pull/78) [`9a65f11`](https://github.com/sync/gratos/commit/9a65f1118ad5cad314fa573920f9b4d710904fc0) Thanks [@sync](https://github.com/sync)! - Effect 4.2.0: `effect` and `@effect/platform-node` are now peers at `^4.2.0`. A Stream subscription source that the request closes while its pull is starting is interrupted and released by Effect's own iterator, as it is in 4.2.0, with no extra wait in Gratos.

## 0.5.0

### Minor Changes

- [#77](https://github.com/sync/gratos/pull/77) [`8087352`](https://github.com/sync/gratos/commit/80873520f4efd97fee17ad1cfb2044d087c21da8) Thanks [@sync](https://github.com/sync)! - New: `gratos dev [--tsconfig <path>] [--restart] <entry>`, a dev loop that reloads your app in the same process. It keeps a TypeScript session warm, regenerates the schema on each save, and runs your app, where the new `serveDev` from `gratos/dev` serves it: each save that changes the models, the services or the wiring builds a new copy of the app and switches the requests to it, in well under a second (about 60 to 100 ms on the example app, against about 0.9 s for a restart). A failed build answers every request with a 500 `GRATOS_ERROR` until the next good save. A change a reload cannot reach (the entry, a file it loaded only once, `package.json`) restarts the process, and `--restart` restarts it on every save. Importing `gratos/dev` no longer loads TypeScript: `devSchema` and `loadSchema`, which still work as before, load the compiler only when they run.

### Patch Changes

- [#74](https://github.com/sync/gratos/pull/74) [`b0a9d3f`](https://github.com/sync/gratos/commit/b0a9d3f86e2a3e2e70d7c2e0158a3438e94ab376) Thanks [@sync](https://github.com/sync)! - The `gratos` CLI builds faster: about 1.1× to 1.2× on a 300-model project. It imports Effect's modules by subpath, keeps the answers to the TypeScript symbol lookups it repeats, and reads a program's syntactic diagnostics in one call. Its output is unchanged.

## 0.4.1

### Patch Changes

- [#49](https://github.com/sync/gratos/pull/49) [`b12700f`](https://github.com/sync/gratos/commit/b12700fa818d7566233f59bca5576749d72518cb) Thanks [@sync](https://github.com/sync)! - The README, the bundled `llm-docs/gratos/differences.md` and the `libraryImport` option's description call `Int`, `Float`, `ID`, `GqlInfo` and `GqlScalar` the schema's types, not Grats' types, and `gratos-server`'s comments say what Gratos generates. Nothing behaves differently.

## 0.4.0

### Minor Changes

- [#44](https://github.com/sync/gratos/pull/44) [`ac0892c`](https://github.com/sync/gratos/commit/ac0892ce4bd7c21398254465b0238437e4164d26) Thanks [@sync](https://github.com/sync)! - Gratos now reads its options from a `gratos` key in `tsconfig.json`. A `grats` key is an error that says to rename it: rename the key, and keep its options as they are. The compiler's messages name Gratos and link to gratos.dev and to Gratos' issues, and the default headers of the generated files say "generated by Gratos (https://gratos.dev)". Run `gratos` once after upgrading to rewrite the headers; until then, `gratos --check` reports the generated files as out of date.

- [#46](https://github.com/sync/gratos/pull/46) [`6734c85`](https://github.com/sync/gratos/commit/6734c85832706485936a2a727234099ab2fe1418) Thanks [@sync](https://github.com/sync)! - The generated schema writes the directive annotations of every schema element in `extensions.gratos.directives`, beside Gratos' own markers, instead of `extensions.grats.directives`. Update the code that reads them together with the regenerated schema: a reader that still looks under `extensions.grats` finds nothing (a permission check written that way would leave its field unguarded). `gratos/dev` renames `GratsDevError` (and its `_tag`) to `GratosDevError`, and the error code of the 500 answer while a save is broken from `GRATS_ERROR` to `GRATOS_ERROR`. The example app's environment variable is `GRATOS_DEV`.

### Patch Changes

- [#47](https://github.com/sync/gratos/pull/47) [`9327343`](https://github.com/sync/gratos/commit/9327343d5adb4e0a2b9718e1a22f09481d14db03) Thanks [@sync](https://github.com/sync)! - The bundled Effect guide (`llm-docs/gratos/effect.md`) says where each return type is valid by the `Subscription` type, not by `@gqlSubscriptionField`, lists `Promise<AsyncIterable<A>>` as a subscription source, and says that a list field returning an `AsyncIterable` fails under `jit()` (return an array there, or keep the field on graphql-js with `jit({ isSafe })`).

## 0.3.0

### Patch Changes

- [#40](https://github.com/sync/gratos/pull/40) [`a3b31dd`](https://github.com/sync/gratos/commit/a3b31dd1de49316c5f652da641ae90795605c109) Thanks [@sync](https://github.com/sync)! - The packages' npm pages link to the documentation at https://gratos.dev, and list keywords and the issue tracker.

## 0.2.0

No changes in this release.

## 0.1.0

### Minor Changes

- [#19](https://github.com/sync/gratos/pull/19) [`2e75f9b`](https://github.com/sync/gratos/commit/2e75f9bf7d8805ed08e0cb0c3035f82e2c9654c6) Thanks [@sync](https://github.com/sync)! - The first release of Gratos.

  `gratos` is Grats, the GraphQL server generator for TypeScript, on the TypeScript 7 API: annotate your types and functions with docblock tags, and the `gratos` CLI writes the GraphQL schema. Resolvers can return `Effect.Effect` and `Stream.Stream`, and `gratos/dev` keeps a dev server up while it rebuilds the schema on every save.

  `gratos-server` is a small, plugin-based GraphQL-over-HTTP server for Web `Request` and `Response`. It streams `@defer` and `@stream` results and subscriptions over SSE, bounds the request body, can run on `graphql-jit`, and `gratos-server/effect` runs Effect and Stream resolvers with one trace per request and a drained shutdown.

  Both packages need Node 26.13 or later, and share one version.
