# gratos-server

## 0.9.0

No changes in this release.

## 0.8.2

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

### Minor Changes

- [#115](https://github.com/sync/gratos/pull/115) [`8514b12`](https://github.com/sync/gratos/commit/8514b12046989f7c6971b83636fa7546ba426f71) Thanks [@sync](https://github.com/sync)! - A new incremental format for Relay: `Accept: multipart/mixed; incrementalSpec=relay` gets `@defer` and `@stream` results as the payloads Relay's network layer reads as they are, so a Relay fetch function needs a multipart reader and no converter. Each part is an array of payloads Relay can apply as one batch: each streamed item at `[...listPath, index]`, each deferred fragment once it completes (with its whole selection, so no `deferDeduplicatedFields`, and with its field errors), failures listed on a payload Relay skips, and `hasNext: false` on the response's last payload. The executors run graphql 17's format (`ExecuteInput.incrementalFormat` is `"incrementalSpec=v0.2"`), and the result hooks see its payloads before they are converted. Under this format, a query whose `@defer` or `@stream` has no label is refused before it runs, with a request error (400 under `application/graphql-response+json`). New export: `INCREMENTAL_SPEC_RELAY`.

## 0.7.1

### Patch Changes

- [#108](https://github.com/sync/gratos/pull/108) [`7cb1e4f`](https://github.com/sync/gratos/commit/7cb1e4f4dbfd92082d86ed23ff07aa8507408874) Thanks [@sync](https://github.com/sync)! - A client's abort now reaches a resolver waiting on `info.getAbortSignal()` even when nothing but `handle()` holds the `Request`. On Node (undici), a `Request` follows the signal it was built with only while the `Request` is reachable, so a garbage collection during the wait used to lose the abort, and the resolver waited forever. `handle()` now keeps the `Request` alive until it returns or the core's signal has aborted. A streamed response is kept alive by its body, which the platform holds while it sends it, and the Effect route keeps a Web-backed request it rebuilds alive with its source, so a subscription streamed through `effectRoute` also stops when the client leaves.

## 0.7.0

### Minor Changes

- [#96](https://github.com/sync/gratos/pull/96) [`394e984`](https://github.com/sync/gratos/commit/394e98451544b50b38a2100afb8937b11e174fa7) Thanks [@sync](https://github.com/sync)! - Effect 4.2.1: `effect` is now a peer at `^4.2.1`.

## 0.6.3

### Patch Changes

- [#88](https://github.com/sync/gratos/pull/88) [`7bc15b8`](https://github.com/sync/gratos/commit/7bc15b8b67c00e1a16e7f5bde89e6eb5ec8e6cee) Thanks [@sync](https://github.com/sync)! - Faster request handling and Effect resolvers: about 1.1–1.2× on large Effect queries and about 1.1–1.5× on small queries, with large plain queries and subscriptions unchanged. No behaviour change.

## 0.6.2

No changes in this release.

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- [#78](https://github.com/sync/gratos/pull/78) [`9a65f11`](https://github.com/sync/gratos/commit/9a65f1118ad5cad314fa573920f9b4d710904fc0) Thanks [@sync](https://github.com/sync)! - Effect 4.2.0: `effect` and `@effect/platform-node` are now peers at `^4.2.0`. A Stream subscription source that the request closes while its pull is starting is interrupted and released by Effect's own iterator, as it is in 4.2.0, with no extra wait in Gratos.

## 0.5.0

### Patch Changes

- [#72](https://github.com/sync/gratos/pull/72) [`86c9bb4`](https://github.com/sync/gratos/commit/86c9bb4723494ce7a8a9b8785842eb7bbde300b0) Thanks [@sync](https://github.com/sync)! - Effect resolvers are faster: a query with many Effect fields runs about 1.6× faster through `handle()`, because each field's span no longer captures a stack trace. The spans, their parents, attributes and sampling are unchanged; a defect's stack still names its field (`at resolve Query.field`), without a location inside gratos-server. The server also caches the Accept values it has negotiated.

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

### Minor Changes

- [#37](https://github.com/sync/gratos/pull/37) [`f6df1e5`](https://github.com/sync/gratos/commit/f6df1e563cc2017013ec1e83e13dbfd922ab5f4c) Thanks [@sync](https://github.com/sync)! - `control.closeStreams()` ends every subscription for a shutdown, so a deploy does not wait for open streams. An open subscription stream ends cleanly without `event: complete` (its client subscribes again) and its source is stopped; a subscription whose source setup is still pending, and every new one, gets a 503 with the code `SERVER_SHUTTING_DOWN` at once, without its setup running or being waited for. One-shot SSE answers, a stream whose source has already failed (it still sends that error and `complete`), and every other request are left alone. `control.closingStreams()` says whether it was called. The Effect layer records these ends as `RequestEnded`, not as a client abort.

### Patch Changes

- [#40](https://github.com/sync/gratos/pull/40) [`a3b31dd`](https://github.com/sync/gratos/commit/a3b31dd1de49316c5f652da641ae90795605c109) Thanks [@sync](https://github.com/sync)! - The packages' npm pages link to the documentation at https://gratos.dev, and list keywords and the issue tracker.

## 0.2.0

### Minor Changes

- [#26](https://github.com/sync/gratos/pull/26) [`f8df936`](https://github.com/sync/gratos/commit/f8df936b8868cf9913edf32b5c42c162d4188683) Thanks [@sync](https://github.com/sync)! - Incremental delivery speaks graphql 17's own format beside the 2022 one. A client that sends
  `Accept: multipart/mixed; incrementalSpec=v0.2` gets `pending`, `incremental` (with `id`) and
  `completed`, from `experimentalExecuteIncrementally`, which runs a field selected both deferred and
  not once. `deferSpec=20220824`, a bare `multipart/mixed`, a wildcard or no Accept header still get
  the 2022 format, and only a range that names `incrementalSpec=v0.2` selects the new one; quality
  values decide when both are listed, and the Content-Type names the format sent.

  - `ExecuteInput.incrementalFormat` is the negotiated format (`undefined` when the client accepts
    no multipart type). `incremental()` and the default executor run the matching graphql function.
    An executor of your own that returns incremental results in the other format gets a 500, its
    result closed unsent. `IncrementalResults` now covers both formats: annotate an object literal
    you build as one of them (`LegacyExperimentalIncrementalExecutionResults`, say) if TypeScript
    cannot tell which.
  - `payloadErrors()` and `mapPayloadErrors()` read `completed[].errors` too (a failed deferred
    fragment or stream), so `maskErrors()`, `reportErrors()` and the Effect layer's error count cover
    them.
  - An `onResult` replacement of graphql 17's initial payload keeps the `pending` it leaves out, so
    a hook that rebuilds the initial payload from its data, errors and extensions no longer drops the
    work it announces. Every other member is the hook's to keep or leave out.
  - New exports: `INCREMENTAL_SPEC` (`"v0.2"`) and the `IncrementalFormat` type.

- [#24](https://github.com/sync/gratos/pull/24) [`5edd2e6`](https://github.com/sync/gratos/commit/5edd2e6fa38bd1d6a2beb12849e9f84085130364) Thanks [@sync](https://github.com/sync)! - Trusted documents and an SSE heartbeat.

  - The core reads a top-level `documentId` (the GraphQL over HTTP persisted documents proposal). A `documentId` that is not a string, or one sent with a `query`, is a 400.
  - A new plugin hook, `onReady({ schema, validationRules })`, checks every schema before the server serves it, and throws to refuse it: once at startup, after every `onServer` hook (a refusal throws from `createServer`, or fails an async startup), and on every later `control.replaceSchema`, which then keeps the current schema and rethrows.
  - `trustedDocuments({ documents })` runs only the documents of a map of id to text, the shape relay-compiler's persisted queries write. It validates every entry in `onReady`, serves a known `documentId` over JSON, `multipart/mixed` and SSE, and refuses an unknown id (`PERSISTED_DOCUMENT_NOT_FOUND`) or a query sent as text (`PERSISTED_DOCUMENT_REQUIRED`) before anything executes.
  - GraphQL-over-SSE streams send a `:` comment line after 30 seconds without an event, while the client reads, so proxies that close idle responses keep them open. `createServer({ sseHeartbeatMs })` sets the interval, and `false` turns it off.
  - A failed async startup is logged once, not again for every request.
  - `gratos-server/effect`: a subscription's Stream now sees why it stopped. When the client leaves, the Stream (its `Stream.onExit`, the finalizers of its scope) is interrupted with `HttpServerError.ClientAbort`, as a field resolver is, instead of a bare interrupt.

## 0.1.0

### Minor Changes

- [#19](https://github.com/sync/gratos/pull/19) [`2e75f9b`](https://github.com/sync/gratos/commit/2e75f9bf7d8805ed08e0cb0c3035f82e2c9654c6) Thanks [@sync](https://github.com/sync)! - The first release of Gratos.

  `gratos` is Grats, the GraphQL server generator for TypeScript, on the TypeScript 7 API: annotate your types and functions with docblock tags, and the `gratos` CLI writes the GraphQL schema. Resolvers can return `Effect.Effect` and `Stream.Stream`, and `gratos/dev` keeps a dev server up while it rebuilds the schema on every save.

  `gratos-server` is a small, plugin-based GraphQL-over-HTTP server for Web `Request` and `Response`. It streams `@defer` and `@stream` results and subscriptions over SSE, bounds the request body, can run on `graphql-jit`, and `gratos-server/effect` runs Effect and Stream resolvers with one trace per request and a drained shutdown.

  Both packages need Node 26.13 or later, and share one version.
