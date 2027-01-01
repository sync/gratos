# gratos-server

## 0.14.2

### Patch Changes

- [#166](https://github.com/sync/gratos/pull/166) [`a64bab1`](https://github.com/sync/gratos/commit/a64bab198f3e2a2b93a3cb975f417dd36bfe9ea2) Thanks [@sync](https://github.com/sync)! - A `@defer` or `@stream` that ends early because something beside it failed now says so. When a non-null field fails in a deferred fragment, or a stream fails, the unfinished `@defer`s and `@stream`s in the same object end too, without their data. They used to complete as if they were whole; each now has an error in `completed[].errors` (`failures` in Relay's format), with the code `DEFERRED_DROPPED`. `reportErrors()` receives it as well. A part that was never announced in `pending`, such as a `@defer` in the item a stream fails with, has no error of its own.

- [#166](https://github.com/sync/gratos/pull/166) [`41fa1c1`](https://github.com/sync/gratos/commit/41fa1c16faa49ef0e6830baea299576ba93979c2) Thanks [@sync](https://github.com/sync)! - A `logger` that fails no longer breaks a request or ends the process. A logger that threw could make `handle()` reject, and an async one that rejected was an unhandled rejection. Its entry now goes to the console, with its own error. The same holds for a `reportErrors()` log and an `onDefect` callback. An async `onSpanEnd` that rejects goes to the Effect logger, as one that throws did.

## 0.14.1

No changes in this release.

## 0.14.0

### Minor Changes

- [#160](https://github.com/sync/gratos/pull/160) [`b09ec92`](https://github.com/sync/gratos/commit/b09ec92ef35375770b7f6881fd4444118215e7fa) Thanks [@sync](https://github.com/sync)! - New limits for a server that takes any query.

  **Breaking:** a query sent as text is refused when it is longer than 65,536 characters (400, `QUERY_TOO_LONG`), or when the names of its fields are longer than that together, with each fragment written out where it is spread. Raise it with `createServer({ maxQueryLength })`, or turn it off with `Infinity`. Trusted documents are not checked.

  - `incremental({ maxDeferred })` refuses an operation that uses `@defer` and `@stream` more often than that (400, `TOO_MANY_DEFERRED`). There is no limit by default. `deferredCount()` is the same count, for a check of your own.
  - The document cache and `apq()`'s store also bound the memory they keep, so very large queries leave room for fewer.
  - `apq()` refuses a `sha256Hash` that is not a SHA-256 (400, `PERSISTED_QUERY_NOT_SUPPORTED`).
  - `maskErrors({ message })` now applies to a subscription whose source throws something other than an Error: it got the default message.
  - `reportErrors()` and `maskErrors()` handle a deferred part with a very large number of errors, where the response used to fail.

  "A server that takes any query" in `server.md` lists what else such a server needs.

## 0.13.0

### Minor Changes

- [#149](https://github.com/sync/gratos/pull/149) [`37ac783`](https://github.com/sync/gratos/commit/37ac7838d47b8b6fdba649ec84aa4a724d4397ea) Thanks [@sync](https://github.com/sync)! - Gratos runs on [gqqql](https://github.com/kitten/gqqql)'s own packages (`@gqqql/*`) instead of our fork, `@dblechoc/gqqql`. Queries without `@defer` or `@stream` get the same answers, but for the two input rules below.

  **Breaking, for queries with `@defer` or `@stream`:**

  - A slow `@defer` at the list's object or above it can hold back the later items of a `@stream`.
  - When a non-null (`!`) field fails in a deferred fragment, the unfinished `@defer`s and `@stream`s in the same nullable object end without their data and without an error. Fields are nullable in Gratos unless you use `@killsParentOnException`, and a nullable one that fails still ends nothing.
  - When two deferred fragments select the same object, and the first payload does not have it, the whole object arrives at once, when all of it is ready.
  - When a `@defer` nested in another repeats a field that is selected outside both, neither defers.
  - Very many overlapping `@defer`s in one selection are deferred like any others, where past a limit they were all sent in one answer. A client that accepts only JSON now gets a 406 for such a query.

  **Breaking, for resolvers and inputs:**

  - Arguments are read-only: the calls for a list's items share them. Copy what you change.
  - A null variable in `@skip` or `@include` counts as `false`, where it failed the fields beside it.
  - A nullable variable that has a non-null default is accepted for a `@oneOf` field.

  An argument error of a subscription no longer has a `path` (its `extensions.inputPath` names the argument).

  `gratos-server` also no longer logs a list's source (an async iterable, streamed or not) that fails as it closes, and never opens one that comes after the client left. A subscription's source is still closed, and logged. "Upgrading to 0.13" in `server.md` has the whole list.

## 0.12.2

### Patch Changes

- [#147](https://github.com/sync/gratos/pull/147) [`431ad44`](https://github.com/sync/gratos/commit/431ad44a7e43a19691b6fd80157bcc1ab1de3c0a) Thanks [@sync](https://github.com/sync)! - `gratos-server` logs a subscription source's failed cleanup again when the client leaves, or `closeStreams()` is called, while the source is still opening. 0.12.1 stopped logging it. A source whose setup answers later is now covered too: its failure was never logged since 0.11.0. What clients receive doesn't change.

  Both packages move to `@dblechoc/gqqql` 0.1.1-fork.2, which makes this possible.

## 0.12.1

### Patch Changes

- [#143](https://github.com/sync/gratos/pull/143) [`42ccbc3`](https://github.com/sync/gratos/commit/42ccbc33bf21f22f9895f46e8302aff962b0cf6c) Thanks [@sync](https://github.com/sync)! - Update the GraphQL engine to `@dblechoc/gqqql` 0.1.1-fork.1, which takes in the fixes of [gqqql](https://github.com/kitten/gqqql) 0.1.1. Nothing changes in how your schema compiles or how requests are answered.

- [#144](https://github.com/sync/gratos/pull/144) [`104f581`](https://github.com/sync/gratos/commit/104f581e610147cd927641b7cf8fd85dc009c36e) Thanks [@sync](https://github.com/sync)! - A custom scalar's `parseValue` now always receives a `true` or `false` that a client writes in its query. When any argument or input field in your schema had the same value as its default, `{ order(token: true) }` reached the resolver without `parseValue` being called, so a scalar that refuses booleans let it through. Values sent as variables were not affected.

## 0.12.0

### Minor Changes

- [#141](https://github.com/sync/gratos/pull/141) [`805e1ab`](https://github.com/sync/gratos/commit/805e1abebd5d0af99ec72e40673c23b22ceebb0a) Thanks [@sync](https://github.com/sync)! - `gratos` no longer needs the `graphql` package. The compiler checks your schema with [gqqql](https://github.com/kitten/gqqql), the engine `gratos-server` runs it on, so a schema that compiles is one the server accepts, once it has a `Query` type. The generated files don't change, and compiling is about 10% faster in our benchmark.

  **After you upgrade,** remove `graphql` from your `package.json`, unless your own code or another package (Apollo Client, say) needs it.

  **The compiler now also refuses:**

  - a type with the name of a built-in one, such as a `@gqlType` named `String` (a `@gqlScalar` named `String` is still fine);
  - a directive applied within its own definition, or within the types of its arguments;
  - a number too large for a `Float`, such as `1e400`, in any default value or `@gqlAnnotate` tag;
  - a `@gqlDirective` on `FRAGMENT_VARIABLE_DEFINITION`, which is not in the GraphQL specification;
  - a description or a default value with half of a surrogate pair, such as `"\ud800"`, which GraphQL cannot read.

  **Error messages:**

  - A wrong value in a `@gqlAnnotate` tag is reported at the tag. It used to point into a "GraphQL request" that was in none of your files.
  - Wrong values in `@gqlAnnotate` tags are reported together with most of the schema's other errors, not after you fix those.
  - A name that GraphQL does not allow, such as `café` or an enum value `"a b"`, is reported where you wrote it.
  - Syntax errors in `@gqlAnnotate` and `@gqlDirective` tags are worded differently, and no message suggests another name ("Did you mean").

## 0.11.0

### Minor Changes

- [#138](https://github.com/sync/gratos/pull/138) [`b434836`](https://github.com/sync/gratos/commit/b43483606ffa511373b1a1fbe5e4b7a8015cdd60) Thanks [@sync](https://github.com/sync)! - `gratos-server` runs operations on [gqqql](https://github.com/kitten/gqqql) (a fork of it, `@dblechoc/gqqql`) instead of graphql-js. In our benchmark a plain resolver serves about 1.8 times as many requests a second, and an Effect resolver about 1.1 times. Resolvers, `GqlInfo` and the generated schema don't change. ["Upgrading to 0.11"](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/server.md#upgrading-to-011) lists each replacement.

  `graphql` is no longer a peer of `gratos-server`. `gratos`, the compiler, still needs it, as a development dependency.

  **Breaking, for clients:**

  - The 2022 format of `@defer` and `@stream` (`deferSpec=20220824`) is gone. `incrementalSpec=v0.2` is now the default, also for a bare `multipart/mixed`, and `incrementalSpec=relay` stays. **Apollo Client 4: use `GraphQL17Alpha9Handler`. Apollo Client 3 cannot read it:** its `@defer` queries get a 406, so remove the directive or upgrade.
  - Error messages are worded differently (`Field viewer is not defined on Query.`), never suggest names, and have `extensions.coordinate`. Only a syntax error has `locations`.

  **Breaking, for resolvers and scalars:**

  - **graphql-js' `GraphQLError` is no longer an error for the client:** `maskErrors()` hides its message. Throw a `GqlError`, or `gqlError()` for an HTTP status.
  - A result must already have its field's type. A numeric string for an `Int` or a `Float`, a number for a `String` or a `Boolean`, a `Date` or a `bigint` for any of them, is now an error on that field: convert it in the resolver. An `ID` may still be a number.
  - `info.variables`, and an input object that is a default of the schema, have no prototype, as other input objects had none already: use `Object.hasOwn(input, "x")`, not `input.hasOwnProperty("x")`.
  - A custom scalar's `serialize` that throws is masked like any other unexpected error, unless it throws a `GqlError`.

  **Breaking, for plugins:**

  - The `schema`, `document` and `operation` that hooks receive are gqqql's, and `validationRules` are too. Import `parse`, `visit`, `Kind`, `getField` and the types from the new entry `gratos-server/graphql`. **Port every rule, a depth or cost limit above all.** One with a graphql-js visitor (`{ Field: … }`) fails the request, but one with only `enter` lets it through: `node.kind` is a number now, never `"Field"`.
  - **A name is a plain string:** `operation.name`, not `operation.name?.value`, and `field.name`, not `field.name.value`. The type checker finds the old ones, but in plain JavaScript they are quietly `undefined`, so a hook that blocks an operation or a field by its name would let it through. `operation.operation` doesn't change.
  - `DEFER_SPEC` and a plugin's `hideSuggestions` are gone.

  **Also different:**

  - A document nested more than 256 levels deep is refused, and comments no longer count towards `maxTokens`.
  - Once a non-null field has failed, the rest of its parent may not run, and its errors may be missing.
  - Streamed items that are ready together arrive in one part. A `@stream` on a list that is also selected without it, or in a `@defer`, is ignored. A failed stream drops what its items still deferred.
  - An `ID` made from a number is written out in full (`1e21` is `"1000000000000000000000"`).
  - A subscription's source, or a list's AsyncIterable, that opens after its client left is now closed.
  - When a result is closed early, a failed cleanup of its lists' open AsyncIterables is logged, as a subscription's source already was. A response that is refused (a 406, a failing hook's 500) no longer waits for either cleanup.
  - `info.selection` fails its field past 65,536 steps in a request.

## 0.10.0

### Minor Changes

- [#133](https://github.com/sync/gratos/pull/133) [`3800dd6`](https://github.com/sync/gratos/commit/3800dd61b6dcf496604ef573e151ee0aadcf9ad5) Thanks [@sync](https://github.com/sync)! - graphql-jit support is removed, and a plugin can no longer supply its own executor.

  **Breaking, `gratos-server`:**

  - `jit()`, the `gratos-server/jit` entry and the optional `graphql-jit` peer are gone. Remove the import, `jit()` from your plugin list and `graphql-jit` from your dependencies: every operation runs on graphql-js.
  - `onExecute` can only refuse an operation, by throwing. A plugin that still returns an executor, to deny an operation for example, now fails the request with an error instead: throw a `GqlError` (see `gqlError`). To answer a request without executing it, return a Response from `onRequest`.
  - `onExecute`'s input no longer has `phase`, `incrementalFormat` or `bindOperation`, and `onPhase` reports only `parse` and `validate`.
  - `usesIncrementalDelivery` and the types `Executor`, `ExecutorResult`, `IncrementalFormat`, `IncrementalResults` and `NextExecutor` are no longer exported.

  **`gratos`:**

  - The compiler no longer writes `extensions.gratos.jit: false` on a field whose resolver takes a `GqlInfo` parameter. Run `gratos` to regenerate your schema, or `gratos --check` fails.

- [#136](https://github.com/sync/gratos/pull/136) [`9d41ddc`](https://github.com/sync/gratos/commit/9d41ddc279c355a79742e7e1df684446b23acafd) Thanks [@sync](https://github.com/sync)! - Resolvers, custom scalars and plugins now use Gratos' own types instead of graphql-js' ones. ["Upgrading to 0.10"](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/server.md#upgrading-to-010) lists each replacement.

  **Breaking, for resolvers and scalars:**

  - `GqlInfo` is Gratos' own type: `fieldName`, `parentType` (the name), `path` (an array), `operationType`, `variables`, `signal` and `selection`. `info.selection.has("customer", "name")` says whether the query selects a field, across fragments and aliases. `getAbortSignal()`, `fieldNodes`, `operation`, `schema` and the rest of graphql-js' `GraphQLResolveInfo` are gone.
  - A custom scalar no longer has `parseLiteral`, and `createServer` refuses one that does. A literal in the document reaches `parseValue` as a plain value, as a variable does. There, an integer outside JavaScript's safe range arrives as a `bigint`, which JSON can't send without a `serialize`, and an enum value as a string.

  **Breaking, for plugins (`gratos-server`):**

  - The `wrapExecution` hook and the type `ExecutionWrapper` are gone. Put a request's state on the context value.
  - `onExecute` gets one argument. The schema and the variables are in it; **a check that read the context from the second one moves to `onContext`**, which can throw too. Reading the second one fails the request, and `createServer` refuses a plugin with a `wrapExecution`.
  - `gqlError()` and `cancelled()`, and `fromCause()` for a typed failure, give a `GqlError`, which is not an `instanceof GraphQLError`.
  - `onReady` gets `{ schema, validate }`: `validate(query)` replaces `validationRules`.
  - `onResult` deals in `GqlResult`, and `reportErrors()`, `payloadErrors()` and `mapPayloadErrors()` in `GqlResultError`. `MappedPayload` is gone, and `wrapSubscribe` has one type parameter.
  - The errors `onResult` reads are plain objects, not `GraphQLError`s. Only their `message`, `path`, `locations` and `extensions` are sent.
  - `trustedDocuments()` also checks each document against `maxTokens`, at startup and in `replaceSchema`.

  **New:**

  - `GqlError`, an error for the client: `throw new GqlError("Not found", { extensions: { code: "NOT_FOUND" } })`. `gqlError()` makes one with an HTTP status. graphql-js' `GraphQLError` still works for now.
  - `onExecute` also gets `schema`, `query` (the validated text) and `variables`.
  - The Effect layer no longer needs `AsyncLocalStorage`, and a query's Effect that comes after its request has ended never joins a later request on the same Request object.

- [#135](https://github.com/sync/gratos/pull/135) [`f6dbb93`](https://github.com/sync/gratos/commit/f6dbb93572f77b25d3d09ed0e886a6786b13f833) Thanks [@sync](https://github.com/sync)! - `getSchema()` returns your schema as plain data, a `GratosSchema`, instead of a graphql-js `GraphQLSchema`.

  ```ts
  {
    typeDefs: `type Query { order(id: ID!): Order }`,
    fields: { "Query.order": { resolve(_source, args) { … } } },
  }
  ```

  **Upgrade `gratos` and `gratos-server` together, then run `gratos`** to regenerate `schema.ts`. A schema from an older Gratos is refused with that advice.

  **If you act on directive annotations, for permissions above all, rewrite that code.** The graphql-js schema that `onReady` and validation rules see no longer has them in its `extensions`: reading `extensions.gratos.directives` of an annotated element now throws, so that a check cannot pass by finding nothing. After the upgrade, check that a user without the role is refused. [Permissions](https://gratos.dev/docs/permissions) has the new wrapper.

  **Breaking, `gratos`:**

  - The generated `schema.ts` works with `gratos-server` only: it no longer plugs into other GraphQL servers, nor merges with a graphql-js schema.
  - To change a resolver, copy the schema: `{ ...schema, fields: { ...schema.fields, "Query.order": { resolve } } }`. A field that is a plain property of its object has no entry.
  - Directive annotations moved from each graphql-js object's `extensions.gratos.directives` to `schema.directives`, by coordinate: `"Query.order": [{ name: "assert", args: { is: "ADMIN" } }]`. Loop over `schema.directives`, replace entries in a copy of `schema.fields`, and serve that copy; a plain property has no entry, so wrap `source[name]`.
  - A custom `libraryImport` module must also export the type `GratosSchema`.
  - `EXPERIMENTAL__emitResolverMap` is removed: `schema.fields` is the resolver map.

  **Breaking, `gratos-server`:**

  - `createServer({ schema })`, `control.schema()`, `control.replaceSchema()`, `onServer`, `effectSchema()` and `withIncrementalDirectives()` take and give a `GratosSchema`. `onReady` still gets the graphql-js schema.
  - `effectSchema()` returns a copy, and no longer changes the schema it is given: serve the one it returns. From `onServer`, pass it to `control.replaceSchema()`.

  The `@semanticNonNull` check moved from the generated code to the server. It runs on the value a field finally has, after your own wrappers, and no longer makes every checked field asynchronous.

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
