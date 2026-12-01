# gratos-server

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
