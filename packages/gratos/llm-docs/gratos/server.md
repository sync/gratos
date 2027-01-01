# The Gratos server core

`gratos-server` is a small GraphQL-over-HTTP server. `createServer(options)` returns a
server object, and `createServer(options).handle(request)` is the request entry point: it takes a
`Request` and returns a `Promise<Response>`, so the server runs behind any fetch-style adapter.
The core never imports `effect`. The Effect layer is the separate
`gratos-server/effect` entry, documented in [effect.md](./effect.md); how Gratos differs
from Grats is in [differences.md](./differences.md).

The source of truth is `packages/gratos-server/src/core/types.ts`, whose comments spell out each
contract in full. This page is the map. Code blocks tagged `file=` are compared with that file by
`examples/orders/test/docs.test.ts`, and `packages/gratos-server/test/docs.test.ts` checks that
the hook and option tables below name every hook of `Plugin` and every option of `createServer`.

## createServer

The example app's server: the generated schema wrapped by `effectSchema`, a context factory, and
the plugins in their documented order.

```ts file=examples/orders/src/graphql.ts
  return createServer<Ctx>({
    schema: effectSchema(schema, { failure, isFailure: isAppError }),
    context: async (request) => {
      // Same fiber context and span as the route.
      const session = await runInRequest(request, Session.read(request), services);
      return contextFor(session, request.headers);
    },
```

Options:

| Option              | Default   | What it does                                                                                                                                                                                     |
| ------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schema`            | required  | What the generated `getSchema()` returns, a `GratosSchema`. Wrapped by `effectSchema` first when resolvers return Effects                                                                                                  |
| `rootValue`         | none      | The root value of every operation                                                                                                                                                                |
| `context`           | none      | `(request, { operation, document, params }) => Ctx`, after the operation is known. Required when `Ctx` excludes `undefined`. Resolvers and hooks receive exactly this value                      |
| `plugins`           | `[]`      | The plugins, in order (see below)                                                                                                                                                                |
| `documentCacheSize` | 1000      | Size of the validated-document LRU, keyed by (schema generation, query text). It keeps 64 KiB for each on average, so only very large documents leave room for fewer                                                                                                                     |
| `maxTokens`         | 10000     | Maximum lexical tokens per document, comments not counted                                                                                                                               |
| `maxQueryLength` | 65536 | The longest query a client may send as text, in characters; a longer one is a 400, `QUERY_TOO_LONG`. It also bounds the names of the query's fields in the answer, together, with each fragment written out where it is spread. A query a plugin provides (`trustedDocuments()`, a hash `apq()` knows) is not checked. A positive safe integer, or `Infinity` for no limit |
| `maxBodyBytes`      | 1 MiB     | The largest request body the core reads; a larger one gets a 413. A positive safe integer, or `Infinity` for no limit; anything else (0, a negative number, a fraction, NaN) throws a RangeError |
| `sseHeartbeatMs`    | 30000     | A `:` comment line on a GraphQL-over-SSE stream that has sent nothing for this many milliseconds, while the client reads (see "Streams" below). A positive integer, or `false` for none          |
| `logger`            | `console` | `{ warn, error }`, for drain warnings and failing hooks. Either may be async. One that fails changes no answer: its entry goes to the console                                                                                                                                          |

```ts file=packages/gratos-server/src/core/types.ts
  readonly maxBodyBytes?: number | undefined;
```

A schema is data: `{ typeDefs, fields }`, by hand or from `getSchema()`. A key its `typeDefs` lack
is an error, and so is a graphql-js `GraphQLSchema`, which Gratos generated before 0.10.0 (run
`gratos` again).

`createServer` returns `{ handle, control }`. `control` has `schema()`, `generation()`,
`replaceSchema(schema)` (a new generation: in-flight requests finish on the one they pinned;
after startup, every `onReady` hook checks the schema first, see below), `drain({ warnAfterMs })`,
`draining()`, `closeStreams()` and `closingStreams()` (see "Shutdown" below). Per request, a plugin reads `signalOf(req)` (the core's
abort signal), `startOf(req)` (when `handle()` received it) and `mutationOf(req)` (a mutation's
`started`, `settled` and `status`).

```ts file=packages/gratos-server/src/core/types.ts
  readonly handle: (request: Request) => Promise<Response>;
  readonly control: ServerControl;
```

One Request object, one `handle()` call: every per-request state is keyed by the Request, so
never pass it again while an earlier call on it is in flight (see `Server.handle` in `types.ts`,
and "Contracts to know" in [effect.md](./effect.md)).

The client leaving reaches the core through the Request's `signal`. On Node, a Request follows the
signal it was built with only while the Request itself is reachable, so `handle()` holds it until
it returns, or until the core's signal (`signalOf(req)`) has aborted. A streamed response (GraphQL-over-SSE, multipart) keeps
it reachable through its body: a platform holds the body until it ends or is cancelled, as every
common Node adapter does by sending it. A plugin that watches for a client abort after that keeps
the Request itself, not only `signalOf(req)`. A `clone()` stops following its original's signal
after a garbage collection, even while both are held, and takes no signal of its own: where a call
must see the client leave, pass `handle()` a new Request built with the client's signal instead of
a clone.

## Hooks, in call order

A plugin is an object of optional hooks. Hook lists are built once, at startup, so a hook no
plugin defines costs nothing. The synchronous ones run in the hot loop.

The table gives the order for a query whose document is not cached yet (a cache miss): its parse
and validate phases reach `onPhase` before `onContext`. A cached document reports no phase there.

| Hook            | When                                                                                                                                                                                                | Sync |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `onServer`      | Once, at startup. May replace the schema (`control.replaceSchema`)                                                                                                                                  | no   |
| `onReady`       | Once at startup, once every `onServer` hook has settled, and on every later `replaceSchema`: gets a schema and `validate`, and throws to refuse it                                                  | yes  |
| `onRequest`     | First, at `handle()` entry. Returning a Response answers the request                                                                                                                                | no   |
| `onParams`      | After the body is read, before the "no query" check (so APQ hash-only requests get here). Returns replacement params, or nothing. A throw is a 400, or a 200 SSE error event for an SSE-only client | no   |
| `onPhase`       | A finished phase: parse and validate, on a cache miss                                                                                                       | yes  |
| `onContext`     | After the context factory, once the operation is known, before anything executes                                                                                                                    | no   |
| `onExecute`     | In list order until one throws, before anything executes. Throws to refuse the operation; it returns nothing                                                                             | yes  |
| `onResult`      | Every payload: a result, each incremental payload, each subscription event. Returns a replacement, or nothing; a replacement of an initial payload keeps the `pending` it leaves out, and every other member is the hook's (`hasNext` is always the engine's). Read errors with `payloadErrors` (they sit in `incremental[]` and `completed[]` too) | yes  |
| `onResponse`    | Exactly once per request, on the Response before it goes to the transport (also a streamed one). Not a "stream ended" hook                                                                          | no   |

One more member is read once, at startup: `validationRules`, run with GraphQL's own rules on every
document the cache does not hold yet (see "Validation rules" below).

`onReady({ schema, validate })` checks a schema before the server serves it. Its `schema` is
the engine's, which the server built from your `GratosSchema` (which `control.schema()` and
`onServer` give). `validate(query)` checks a document as the server checks a request's on that
schema (its syntax, `maxTokens`, GraphQL's own rules, every plugin's `validationRules`, and
no `@defer` or `@stream` on a mutation), and returns its errors, none for a document the server
accepts. The hook is synchronous, like `onPhase`, and refuses by throwing:

- **At startup** it runs once, inside the startup barrier, after every `onServer` hook has settled,
  on the schema startup leaves (with `incremental()`'s directives, wherever `incremental()` is
  listed). A `replaceSchema` that an `onServer` hook makes does not run it. When startup is
  synchronous, a refusal throws from `createServer()`. When an `onServer` hook is async, a refusal
  fails the startup as a failing hook does: the error is logged once, and every request gets a
  500.
- **After startup**, `control.replaceSchema(next)` runs every `onReady` on `next` before it
  publishes it. When one throws, the current schema and its generation keep serving, and
  `replaceSchema` rethrows the error.

Rules a plugin keeps:

- **`onExecute` can only refuse.** The `onExecute` hooks run in list order, before anything
  executes, until one throws. A thrown `GqlError` refuses the operation. A hook cannot answer
  the operation: the core always runs it, and a hook that returns a function (an
  executor, before 0.10) fails the request. To answer without executing, return a Response from
  `onRequest`, which gets the Request only. The input of `onExecute`, to read only, is
  `schema` (the engine's, which the operation runs on), `operation`, `document`, `query` (the text, exactly as it was validated), `variables` (as the
  client sent them, not checked yet), `operationName`, `operationKey` and `request`.
- **The body rule.** A plugin that replaces the Response in `onResponse` keeps `res.body`, reusing
  it or wrapping it in a pass-through stream, because body wrappers (the Effect layer's span end)
  depend on it. `serverTiming()` is the reference:

```ts file=packages/gratos-server/src/plugins/serverTiming.ts
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
```

- **State for a request** goes on the context value, which `onContext` may add to, or in a
  `WeakMap` keyed by the Request, which every hook but `onExecute` and the schema hooks receives as
  an argument (`onExecute` has it as `input.request`).

A whole plugin, `readOnly()`:

```ts file=packages/gratos-server/src/plugins/readOnly.ts
export const readOnly = (): Plugin => ({
  name: "readOnly",
  onExecute: ({ operation }) => {
    if (operation.operation === "mutation") {
      throw gqlError("This server is read-only.", 403, { code: "READ_ONLY" });
    }
    return undefined;
  },
});
```

### Validation rules

Operations run on [gqqql](https://github.com/kitten/gqqql), a small GraphQL engine that
`gratos-server` depends on, and not on graphql-js. The hooks' `schema`, `document` and `operation`
are its plain objects, and a graphql-js rule or visitor does not work on them.
`gratos-server/graphql` has what a rule or a cost guard needs: `parse`, `visit` and `visitAll`,
`Kind`, `getField`, `rootType`, `unwrapType`, `possibleTypes`, `isCompositeType`, and the types
(`Document`, `Operation`, `Field`, `Schema`, `ValidationRule`…).

A rule receives a context and returns a visitor. `context` has the `schema`, the `document`, its
`fragments` by name, and `report(message, coordinate?, extensions?)`:

```ts
import { Kind } from "gratos-server/graphql";
import type { ValidationRule } from "gratos-server/graphql";

const NoSearch: ValidationRule = (context) => ({
  enter: (node) => {
    if (node.kind === Kind.Field && node.name === "search") {
      context.report("Search is closed.", "Query.search", { code: "CLOSED" });
    }
  },
});

const plugin: Plugin = { name: "noSearch", validationRules: [NoSearch] };
```

Port a rule written for graphql-js with care, a depth or cost limit above all. A document's names are
plain strings (`node.name`, not `node.name.value`), and `node.kind` is a number: comparing it with
`"Field"` never matches, and so refuses nothing. A visitor has `enter` and `leave` only: one with
graphql-js' `{ Field: … }` fails the request, since it would never be called.

## Errors

An error made for the client is a `GqlError`: `new GqlError(message, { extensions, cause })`, or
`gqlError(message, status, extensions)` for one that also sets the HTTP status. Resolvers and hooks
throw it. Its message and `extensions` are sent as they are; its `cause` never is. Any other error
of an execution is unexpected, graphql-js' `GraphQLError` included: `maskErrors()` hides it. What a scalar's `parseValue` or an `onParams` hook throws says why the client's input is
refused, so its message is sent, masked or not: keep secrets out of it.

Hooks read a result's errors as `GqlResultError`s: `message`, `path`, `locations`, `extensions`, and
`originalError`, what the resolver threw. They are plain objects, never a `GqlError`:
`isUnexpectedError(error)` tells the two kinds apart, by the `originalError`. A hook
changes one by copying it, `{ ...error, message }`, which keeps the `originalError`. Once the hooks
have run, only an error's `message`, `path`, `locations` and `extensions` are sent.

An error about a schema element has its name in `extensions.coordinate` (`"Query.orders"`), one a
resolver throws included. The engine's own errors suggest no names. Only a syntax error has
`locations`. At most 100 validation errors are reported.

A field's value must already be of its type, since the engine converts none: a numeric string for an
`Int`, a number for a `String` or a `Date` for either is an error on that field. An `ID` may be a
number. Convert the value in the resolver.

Arguments are read-only. The calls for a list's items share one arguments object, with its lists and
input objects, so a resolver that changes one changes it for the next item. Copy what you need to
change: `const ids = [...args.ids]`.

A null variable in `@skip(if: $v)` or `@include(if: $v)` counts as `false`. A `@oneOf` input field
takes a nullable variable that has a non-null default.

## The HTTP matrix

GraphQL over HTTP. The statuses below are what a JSON client gets. A client that accepts
`text/event-stream` and no JSON type (an SSE-only client) gets every GraphQL request error (a
parse, validation or variable error, an `onParams` throw, the drain, a refusal, a context or
execution failure) as a 200 with one SSE `next` event holding the errors, then `complete`.
Transport errors stay JSON with their status for every client, an SSE-only one included: a 406, a
415, a 413, and a 400 for the body or for a missing query. A 405 and a 499 have a null body.

| Request                                                                                              | Answer                                                                                   |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| GET, HEAD or any other method than POST                                                              | 405, `Allow: POST`, a null body                                                          |
| A body that is not JSON, not an object, or has a member of the wrong type                            | 400                                                                                      |
| A `documentId` that is not a string                                                                  | 400                                                                                      |
| A `documentId` and a `query` in the same body                                                        | 400                                                                                      |
| No `query` once every `onParams` hook has run                                                        | 400                                                                                      |
| A Content-Type other than `application/json`                                                         | 415                                                                                      |
| An Accept that allows none of the four types below                                                   | 406                                                                                      |
| A body over `maxBodyBytes`                                                                           | 413, before `onParams`: unread when a plain-decimal Content-Length says so, else counted |
| `application/graphql-response+json` (the default): a parse, validation or variable error (no `data`) | 400                                                                                      |
| `application/graphql-response+json`: a result with a `data` entry, null included                     | 200                                                                                      |
| `application/json`, any well-formed request                                                          | 200                                                                                      |
| `gqlError(message, status)` on a result whose `data` is absent or null                               | that status (200–599, not 204, 205 or 304); with data, the status is left alone          |

The core checks how long the client's query is before `onParams`, and that there is a query after
it, since an `onParams` hook can return replacement params:
`apq()` supplies the query of a hash-only request this way, and that request gets its data.
`documentId` is a top-level string member, as in the GraphQL over HTTP persisted documents
proposal. The core only reads it and checks it; `trustedDocuments()` turns a known one into its
query, and without that plugin a `documentId` alone gets the "no query" 400.
As with every member of the body, `null` is the same as absent: `{ "documentId": "…", "query": null }`
(what a Relay fetch function that sends `operation.text` sends for a persisted operation) is a
`documentId` alone.

Beyond the matrix:

| Case                                                                                                                                                                 | Answer                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A query over `maxQueryLength` | 400, `extensions.code: "QUERY_TOO_LONG"`, under `application/json` too; an SSE-only client gets it as a 200 SSE error event |
| An `onParams` hook throws                                                                                                                                            | 400, whatever status the error carries (its extensions are kept); an SSE-only client gets it as a 200 SSE error event                                                                                                                                                                                                |
| A subscription whose Accept does not allow `text/event-stream`                                                                                                       | 406, before its source starts                                                                                                                                                                                                                                                                                        |
| A query whose `@defer` or `@stream` defers part of its result, when the Accept does not allow `multipart/mixed` in any format                                       | 406                                                                                                                                                                                                                                                                                                                  |
| Under `incrementalSpec=relay`, a query with a `@defer` or `@stream` that has no label (none, `label: null` or `label: ""`, whatever its `if`)                         | A request error that points at each one, before the context and any `onExecute` hook: 400 under `application/graphql-response+json` (200 under `application/json`), JSON for a client that accepts only `multipart/mixed`                                                                                                                                                                    |
| An Accept whose only `multipart/mixed` range names an unknown `incrementalSpec`, or a `deferSpec`                                                                       | 406 when nothing else in it is acceptable; beside a JSON type, single results are JSON and a query that defers gets the 406 above                                                                                                                                                                                   |
| A mutation once `control.drain()` has begun                                                                                                                          | 503, `extensions.code: "SERVER_DRAINING"`; an SSE-only client gets it as a 200 SSE error event                                                                                                                                                                                                                       |
| A subscription once `control.closeStreams()` has been called, or one whose source setup is still pending when it is called                                            | 503, `extensions.code: "SERVER_SHUTTING_DOWN"`, JSON for every client (an SSE-only one included, so it subscribes again); a new one's source setup never runs, and a pending setup's signal is aborted                                                                                                               |
| The client left while the operation was being processed (from the context factory to the answer)                                                                     | 499 (`CLIENT_CLOSED_REQUEST`), a null body nobody reads; `onResponse` still runs. A mutation that has started is not cancelled: it finishes, and its answer is built as usual. Earlier phases answer as they would anyway (an `onParams` throw is still a 400)                                             |
| A throw from `onRequest`, a failed async startup (an `onServer` or `onReady` failure), or a throw that is not a GqlError from the context factory or `onContext`     | 500, a masked "Unexpected error." (a throwing `onResponse` is only logged)                                                                                                                                                                                                                                           |
| An `Error` thrown by `onExecute`                                                                                                                                     | For a JSON response: 500, an "Unexpected error." that the result hooks see. `maskErrors()` drops its extensions, the status included, so the answer takes the default status: 400, or 200 under `application/json`. A subscription that accepts SSE gets it as a 200 SSE error event, with or without `maskErrors()` |
| A query whose `@defer` or `@stream` defers part of its result (with `incremental()`)                                                                                 | 200, `multipart/mixed; boundary="-"; incrementalSpec=v0.2`, or `…; incrementalSpec=relay` (Relay's payloads) when the Accept chose it (see below). A query that defers nothing (`@defer(if: false)`) gets a single result as usual |
| `@defer` or `@stream` on a mutation                                                                                                                                  | A validation error: 400, or 200 under `application/json`; an SSE-only client gets it as a 200 SSE error event                                                                                                                                                                                                        |
| A subscription                                                                                                                                                       | 200, GraphQL over SSE (`event: next` …, then `event: complete`)                                                                                                                                                                                                                                                      |

A synchronous throw from `onServer` or `onReady` escapes `createServer()`, so no server is made,
as long as startup has not yet awaited an earlier async `onServer`. Once it has, any later throw
or rejection fails startup instead: it is logged once, `createServer()` returns a server, and
every request then gets the 500. A throw from `onRequest` and a
failed startup come before the Accept header is read, so their 500 is JSON for every client.

The four types a client can accept are `application/graphql-response+json`, `application/json`,
`multipart/mixed` and `text/event-stream`; each is exported as a constant
(`GRAPHQL_RESPONSE_JSON`, `APPLICATION_JSON`, `MULTIPART_MIXED`, `TEXT_EVENT_STREAM`). What a
client must accept depends on the operation:

- **A single result** (a query or a mutation): a JSON type. A client that accepts no JSON type gets
  the result as one SSE event when it accepts `text/event-stream`, else as one multipart part.
- **A query whose `@defer` or `@stream` defers part of its result**: `multipart/mixed`, in one of
  the two incremental formats below, else 406.
- **A subscription**: `text/event-stream`, else 406.
- **No `Accept` header** (or an empty one) allows every type: a single result uses
  `application/graphql-response+json`, a subscription gets SSE, and an incremental result the
  v0.2 format.

### The incremental format

`multipart/mixed` carries incremental results in one of two formats, and the Accept header picks
one, once, in the core:

| Format                                              | Accept that selects it                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| The v0.2 format (`incrementalSpec=v0.2`), the default | `multipart/mixed; incrementalSpec=v0.2`, a bare `multipart/mixed`, `multipart/*`, `*/*`, or no Accept header |
| Relay's payloads (`incrementalSpec=relay`)          | `multipart/mixed; incrementalSpec=relay`                                                                     |

- **The v0.2 format** is GraphQL's own incremental format, the one graphql-js 17 writes, under
  Apollo's media type. It announces each deferred fragment or stream in `pending: [{ id, path,
  label }]` and then sends `incremental: [{ id, data | items, subPath? }]` and
  `completed: [{ id, errors? }]`. A field that is selected both deferred and not runs once, and a
  deferred fragment or stream that failed is in `completed[].errors`, possibly in a payload with no
  `incremental` at all. Apollo Client 4 reads it with
  `incrementalHandler: new GraphQL17Alpha9Handler()`. Apollo Client 3 reads neither format: its
  `@defer` queries get a 406.
- **Relay's payloads** are the v0.2 format, converted once the result hooks
  have seen each payload, into what Relay's network layer reads as it is, so a Relay fetch
  function needs a multipart reader and no converter. Each part is a JSON array of payloads,
  which the fetch function can hand Relay as one batch (`sink.next(part)`):
  - the initial payload: `data`, `errors` and `extensions`, without `pending` and `hasNext`;
  - each streamed item: `{ data, label, path: [...listPath, index] }`; a deferred fragment, once
    it completes: `{ data, label, path }`, the data at its path so far (its whole selection, so
    Relay needs no `deferDeduplicatedFields`), with every field error under that path rebased
    onto it (Relay clears a stored error when a payload resends the field's null without it);
  - a fragment that failed: a payload with data, the failed field set to null and its error on
    it, so Relay keeps going and a component reads the failure with `@catch`;
  - every failure (a failed fragment, a failed stream, a null streamed item), last in its part, in
    a payload Relay skips: `{ "data": null, "extensions": {}, "failures": [{ label, path,
    errors }] }`, with absolute paths, for the fetch function to log;
  - the server's own last errors (a failed source, a response that ended early):
    `{ "errors": [...] }`, which ends the operation in Relay with that message;
  - the last payload of a response the server ended has `hasNext: false` (a skipped
    `{ "data": null, "extensions": {}, "hasNext": false }` when the last part has nothing else):
    a body that ends without it was cut short. Relay ignores `hasNext` and `failures`.

  Relay matches each payload by its label, so under this format every `@defer` and `@stream` of
  a query (in the operation and the fragments it reaches) needs a non-empty string `label`,
  whatever its `if`. A query without one is refused once the operation is selected, before
  `onContext` and any `onExecute` hook (see the HTTP matrix); subscriptions are not checked.
  relay-compiler writes the labels Relay reads (`…$defer$…`), so send relay-compiler's
  documents; a label of your own passes the check but not Relay. Relay streams lists of objects
  only (relay-compiler refuses `@stream` on a list of scalars), and it cannot store a null
  streamed item: one gets no payload, and its errors, if it has any, are in `failures`.
- **Both listed.** Quality values decide, and at equal quality the v0.2 format wins, so a Relay
  client lists it at a lower `q` (the docs site sends `multipart/mixed; incrementalSpec=relay,
  multipart/mixed; incrementalSpec=v0.2; q=0.9`, then JSON). Only a range that names
  `incrementalSpec=relay` selects Relay's payloads, and only those ranges give their quality: a
  bare `multipart/mixed`, `multipart/*` or `*/*` never does. `q=0` refuses one format only
  (`multipart/mixed; incrementalSpec=v0.2; q=0`). A range with an unknown `incrementalSpec`, or
  with a `deferSpec` (the 2022 format, gone since 0.11), accepts no format.
- **The Content-Type** names the format sent: `multipart/mixed; boundary="-"; incrementalSpec=v0.2`
  or `…; incrementalSpec=relay`, also for a single result sent as one part to a client that accepts
  no JSON type (as `[{ …result, "hasNext": false }]` for Relay's payloads). The framing is the same
  in both.
- **No `multipart/mixed` in the Accept.** A query whose `@defer` does not apply still runs, and one
  that does defer gets the 406.
- **Errors.** `payloadErrors(payload)` and `mapPayloadErrors(payload, map)` read and rewrite a
  payload's own errors, each `incremental[].errors` and each `completed[].errors`, so
  `maskErrors()`, `reportErrors()` and the Effect layer's error count cover both formats: the
  result hooks see the v0.2 payloads, before Relay's are made from them.
- **Not over SSE.** Incremental delivery is multipart only; an SSE-only client gets the 406.
- **Limit the `@defer`s of ad hoc queries.** Under `incrementalSpec=relay`, a fragment that completes
  sends all of its object's data so far, so hundreds of `@defer`s side by side in one selection cost
  seconds. On an endpoint that takes any query, set `incremental({ maxDeferred })`;
  `trustedDocuments()` needs no limit.
- **What arrives together.** Streamed items that are ready at the same time arrive in one part. A
  `@stream` on a list that is also selected without it, or in a deferred fragment, is ignored: the
  list arrives whole.
  A stream that fails ends the `@defer`s and `@stream`s its items had not finished, as below. An
  item that arrives in the same part as the failure never announces its own: the stream's error is
  the only one.
- **What waits for what.** A slow `@defer` at the list's object or above it can hold back the items
  after `initialCount`, wherever the query writes it. Do not count on either order: where the slow
  field is decides it, and whether the `@defer` is nested in another. When two deferred fragments
  select the same object, and the first payload does not have it, what both select in it arrives at
  once, when all of it is ready: select the object (its `id`) outside them. And when a `@defer`
  nested in another repeats a field that is selected outside both
  (`{ a ... @defer { b ... @defer { a c } } }`), neither defers: the first payload has it all.
- **A non-null field that fails ends what is beside it.** In a deferred fragment, it fails the nearest
  object above it that can be null, so every unfinished `@defer` and `@stream` in that object ends
  too, without its data. Each has an error of its own in `completed`: "Not finished: a failure in the
  same object ended it.", with the code `DEFERRED_DROPPED` and no `path`. In Relay's payloads that
  error names no field to null, so what the fragment lacks is missing from its payload: read
  `failures`. Gratos types fields as nullable unless you use `@killsParentOnException`, and a nullable
  field that fails is `null` with its error, and ends nothing.
- **Defer around a list, not inside its items.** The deferred part of `rows { id ... @defer { price } }`
  runs item by item, so a batch resolver or a loader behind `price` is called for each. With the
  `@defer` around a second selection of the list, it is called once.

Streams. A GraphQL-over-SSE stream that has sent nothing for `sseHeartbeatMs` (default 30000)
gets a comment line (`:`), which clients ignore and which keeps a proxy that closes idle
responses (Railway's, after 5 minutes) from closing it. The heartbeat follows the client's reads:
the body is pulled on demand, each pull waits for the source's one pending event at most one
interval, and a client that stops reading is sent nothing until it reads again. `false` turns it
off. `multipart/mixed` gets none.

## The shipped plugins, and their order

Every plugin comes from `gratos-server`.

| Plugin                            | What it does                                                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `apq({ store, max })`             | Apollo's automatic persisted queries. Stores a query only once it has passed validation                                             |
| `incremental({ maxDeferred })`    | Adds `@defer` and `@stream` to the schema for queries, in the negotiated format; rejects them on mutations. `maxDeferred` refuses an operation that uses more of them, those of a fragment counted each time it is spread (400, `TOO_MANY_DEFERRED`); no limit by default |
| `reportErrors(log)`               | Hands every error of every payload to `log`, skipping `cancelled()` ones                                                                |
| `maskErrors({ message })`         | Replaces every unexpected error's message (default "Unexpected error.")                                        |
| `serverTiming()`                  | A `Server-Timing` header with each phase and the total                                                                                  |
| `maxDepth(limit)`                 | Refuses an operation nested deeper than `limit` (400, `MAX_DEPTH_EXCEEDED`)                                                             |
| `readOnly()`                      | Refuses every mutation (403, `READ_ONLY`)                                                                                               |
| `trustedDocuments({ documents })` | Runs only the documents of a map of id to text (relay-compiler's persisted queries); refuses a text query and an unknown `documentId`   |

The order: `apq()` first, so the hooks after it see the query a hash stands for (a server that
takes trusted documents only has no use for `apq()`); `reportErrors()` before `maskErrors()`, so the
report sees the unmasked errors. Plugins that only observe or refuse (`serverTiming()`,
`maxDepth()`, `readOnly()`, the Effect layer's `effect()`) go anywhere. The example app's list:

```ts file=examples/orders/src/graphql.ts
    plugins: [
      apq(),
      // This server takes any query, so it limits what one may ask for.
      incremental({ maxDeferred: 20 }),
      maxDepth(10),
      // `context`: resolvers find the app's services also when the server is used without a
      // route (makeServer(...).handle(request) in a test); a route forks with its own context.
      effect({ context: services }),
      serverTiming(),
      reportErrors((error) => {
        report(error);
      }),
      maskErrors(),
    ],
```

## Trusted documents

`trustedDocuments({ documents })` makes the server run only the documents the app's compiler
produced. `documents` is a map of id to document text, the shape relay-compiler's persist step
writes (`persistConfig.file`):

- In `onReady` it validates every entry against the schema the server is about to serve, with the
  server's rules, so a stale map refuses the schema: `createServer()` throws (or the async startup
  fails), and a `replaceSchema` that an entry fails against rethrows and keeps the current schema.
- A request whose `documentId` is in the map runs that document, over JSON, `multipart/mixed` and
  SSE alike.
- A request whose `documentId` is not in the map gets a 400 GraphQL error with
  `extensions.code: "PERSISTED_DOCUMENT_NOT_FOUND"` (what a client built before a deploy sees). A
  request that sends its query as text (or no document at all) gets a 400 with
  `PERSISTED_DOCUMENT_REQUIRED`. Both come from `onParams`: nothing executes. An SSE-only client
  gets them as a 200 SSE error event, as every `onParams` refusal.
- Its `onExecute` also refuses any document that is not one of the map's texts, so a later
  `onParams` hook cannot swap one in, whatever the plugin order.

It has no per-route exception: a route that takes text queries (a playground) is a second
`createServer` without the plugin.

## A server that takes any query

`trustedDocuments()` is the safest choice when you write every client: nobody else's query runs.
A server that takes any query needs limits, and only some have a default:

| Limit | How | Default |
| --- | --- | --- |
| The size of a request | `maxBodyBytes`, `maxTokens`, `maxQueryLength` | 1 MiB, 10,000 tokens, 64 Ki characters |
| How deep a query goes | `maxDepth(limit)` | none |
| How many `@defer` and `@stream` it uses | `incremental({ maxDeferred })` | none |
| How long a list is | your resolvers: cap `first` | none |
| What the whole query costs | an `onExecute` hook that adds up its fields, times the length of their lists | none |
| How many run at once, and for how long | your HTTP server or proxy | none |

`deferredCount(document, selectionSet)` and `selectionDepth(document, selectionSet)` are what the two
plugins count, for a check of your own. gratos.dev's playground takes any query and has all of these
([its server](https://github.com/sync/gratos/blob/main/apps/docs/src/playground/server.ts)).

## Shutdown

`control.drain({ warnAfterMs })` stops accepting mutations (each new one gets the 503, or a 200
`SERVER_DRAINING` SSE error event for an SSE-only client) and resolves once every in-flight
mutation has settled. It has no deadline: `warnAfterMs` only logs the ones still running, every
`warnAfterMs`. Queries and subscriptions are not drained. A drained server stays drained
(`draining()` never goes back to false), so build a new server rather than reuse a drained one;
the Effect layer's `effectRouteLayer` drains in its finalizer, so build the server inside the
layer ([effect.md](./effect.md)).

`control.closeStreams()` ends every subscription, so a deploy does not wait for open streams and
their clients subscribe again, to the new instance. It covers subscriptions only, tracked from the
moment their source setup starts. Once called (`closingStreams()` is then true, for good):

- an open subscription stream ends cleanly, without `event: complete`, and its source is stopped
  (the core signal aborts, then the source's `return()`); a stream whose source has already
  failed is not open any more: it still sends that error and `event: complete`, even when a
  result hook calls `closeStreams()` on the error (the subscription ended with its own error
  before the call, and the client gets that end, not a reconnect);
- a subscription whose source setup is still pending has that setup's signal aborted, and gets a
  503 `SERVER_SHUTTING_DOWN` at once, without waiting for the setup to settle (a source the setup
  gives as the call lands is closed in the background: the 503 never waits for its `return()`);
- a new subscription (a reconnect that reaches this instance over a kept-alive connection, say)
  gets the same 503 at once, and its source setup never runs.

The 503 is JSON for every client, an SSE-only one included: a client reading an event stream fails
the connection on it and subscribes again, where a 200 error event followed by `complete` would end
the subscription. One-shot SSE answers (a single result or a request error to an SSE-only client,
or a subscription whose setup failed) and every other request are left alone. The signals it aborts carry the internal abort kind
`shutdown`: resolvers see the usual `AbortError`, and the Effect layer interrupts their fibers and
Streams with `RequestEnded`, not `ClientAbort`, so traces and `reportErrors()` do not count a deploy
as clients leaving; the operation span of a stream it ends is not a cancel.

Call it before the HTTP server starts waiting for its connections. With `NodeHttpServer`, whose
close waits up to `gracefulShutdownTimeout` for open responses, register a finalizer after
`HttpRouter.serve`, so it runs first:

```ts
const closeStreams = Layer.effectDiscard(
  Effect.addFinalizer(() => Effect.sync(() => server.control.closeStreams())),
);
// Built after the served app, so released before it: the streams end, then the close waits only
// for the requests that end on their own (queries, multipart responses, page renders).
const app = closeStreams.pipe(Layer.provide(served));
```

## Upgrading to 0.14

- A query sent as text is refused over 65,536 characters (400, `QUERY_TOO_LONG`), and so is one whose
  fields' names are longer than that with its fragments written out. If you have such queries, raise
  `maxQueryLength`; `Infinity` turns it off. Trusted documents are not checked.
- `apq()` refuses a `sha256Hash` that is not a SHA-256 with `PERSISTED_QUERY_NOT_SUPPORTED`.

## Upgrading to 0.13

Gratos runs on gqqql's own packages (`@gqqql/*`) instead of a fork of it, and no longer changes how
gqqql delivers `@defer` and `@stream`. No code or schema has to be regenerated.

| Before 0.13 | From 0.13 |
| --- | --- |
| A resolver may change its arguments | They are read-only: the calls for a list's items share them |
| `@stream`ed items arrive beside a slow `@defer` | A slow `@defer` at the list's object or above it can hold them back |
| A `@defer` nested in another defers its other fields, though one is already selected outside both | Neither fragment is deferred |
| Two deferred fragments that select the same new object each bring their own part of it | The whole object arrives at once, when all of it is ready |
| Past a limit of overlapping `@defer`s in one selection, everything is in one answer | They are deferred, however many: a client that accepts only JSON gets a 406 |
| When a non-null field fails a deferred fragment, the fragments and streams beside it still arrive | Those in the same nullable object end without their data, and until 0.14.2 without an error (now `DEFERRED_DROPPED`) |
| A null variable in `@skip` or `@include` fails the fields beside it | It counts as `false` |
| A nullable variable with a non-null default is refused for a `@oneOf` field | It is accepted |
| A subscription's argument error has the field's `path` | It has `extensions.inputPath` only |
| A list's source (an async iterable), streamed or not, that fails as it closes is logged, and one that opens after the client left is closed | It is not logged, and the late one is never opened: a resolver that acquires something before it returns the source releases it itself when `info.signal` aborts. A subscription's source is still closed, and logged |

"The incremental format" above explains the `@defer` and `@stream` ones.

## Upgrading to 0.11

Operations run on gqqql instead of graphql-js. Resolvers, `GqlInfo` and `getSchema()` are as in 0.10,
and need no regeneration. `gratos-server` no longer has `graphql` as a peer: remove it from your
app unless `gratos` (its compiler still needs it) or your own code imports it.

| Before 0.11 | From 0.11 |
| --- | --- |
| A resolver or a hook throws graphql-js' `GraphQLError` | Throw a `GqlError`, or `gqlError()` for an HTTP status. A `GraphQLError` is now an unexpected error, which `maskErrors()` hides |
| `validationRules` from `graphql`, and hooks that walk `document` or `schema` with graphql-js | Import `parse`, `visit`, `Kind`, `getField` and the types from `gratos-server/graphql` ("Validation rules" above). A rule reports with `context.report(message, coordinate, extensions)` |
| A hook that reads `operation.name?.value`, `field.name.value` or `node.kind === "Field"` | `operation.name`, `field.name` and `node.kind === Kind.Field`: a name is a string, and a kind a number. **The type checker finds the old ones, but in plain JavaScript they are quietly `undefined` or false: a hook that blocks an operation or a field by its name would let it through.** `operation.operation` is still `"query"`, `"mutation"` or `"subscription"` |
| Apollo Client 4 with `Defer20220824Handler` | `GraphQL17Alpha9Handler`, also from `@apollo/client/incremental` |
| Apollo Client 3, or any client of the 2022 format (`deferSpec=20220824`), with `@defer` or `@stream` | A 406. Remove the directives, or upgrade the client |
| A bare `multipart/mixed`, or no Accept, gets the 2022 format | It gets the v0.2 format |
| `DEFER_SPEC`, and a plugin's `hideSuggestions` | Gone. Errors never suggest names |
| An error message is matched by its text | The engine words its own errors differently: `Field viewer is not defined on Query.`. They have `extensions.coordinate`, and no `locations` but a syntax error's |
| A resolver returns a value of another type: `"5"` for an `Int`, a number for a `String`, a `Date` | An error on that field: convert it in the resolver. An `ID` may still be a number |
| `hasOwnProperty("x")` on `info.variables`, or on an input object that is a default | They have no prototype, as other input objects: `Object.hasOwn(input, "x")` |
| A deeply nested document | Refused past 256 levels |
| `info.selection` on a very large document | Limited to 65,536 steps for a request; past that, the field that reads it fails |

## Upgrading to 0.10

Resolvers, scalars and hooks no longer see graphql-js' own types, except the schema, document and
rule types of `onReady`, `onExecute`, `onContext`, the context factory and `validationRules`, which
changed in 0.11 (above). Regenerate your schema with `gratos` first, then let the type checker find each use.
`createServer` also refuses what would no longer work: a schema of an older Gratos, a scalar's
`parseLiteral`, or a `wrapExecution` hook. An `onExecute` that still reads its old second argument
fails the request.

| Before 0.10                                                            | From 0.10                                                                                                                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `info.getAbortSignal()`                                                | `info.signal`, never undefined                                                                                                                              |
| `info.fieldNodes` and `info.fragments`, to find what is selected       | `info.selection`: `has("customer", "name")`, `names()` and `at("customer")`. By schema name, across fragments and aliases, without what `@skip` or `@include` leaves out, nor a fragment that cannot apply |
| `info.operation.operation`                                             | `info.operationType`                                                                                                                                        |
| The rest of `info.operation`                                           | The context factory receives `{ operation, document, params }`: put what resolvers need on the context value                                                |
| `info.variableValues`                                                  | `info.variables`: an object of the variables' values                                                                                                   |
| `info.path`, a linked list (`responsePathAsArray(info.path)`)          | `info.path`, an array: `["orders", 0, "total"]`                                                                                                             |
| `info.parentType.name`                                                 | `info.parentType`, the name                                                                                                                                 |
| `info.schema`, `info.returnType`, `info.rootValue`                     | Gone. The schema is what you gave `createServer` (`control.schema()`)                                                                                       |
| `{ ...info }`                                                          | Pass `info` itself on: a copy has no `path`, `signal` nor `selection`                                                                                       |
| A scalar's `parseLiteral(ast)`                                         | Remove it: `createServer` refuses a scalar that has one. A literal reaches `parseValue` as a plain value, so `parseValue` cannot tell it from a variable. An enum value (`{ at: NOW }`) arrives as a string. A literal that holds a variable is parsed when it is used, with the value the variable's own type gave it |
| A large number in a literal                                            | An integer outside JavaScript's safe range (±(2^53 − 1)) reaches a `parseValue` as a `bigint`, which JSON can't send without a `serialize`, and a decimal as a number: send a string to keep its digits. A scalar without a `parseValue` gets both as numbers                                        |
| `new GraphQLError(message, { extensions })`                            | `new GqlError(message, { extensions })`. Until 0.11, a `GraphQLError` you throw still works |
| `gqlError()`, `cancelled()` and `fromCause()` give a `GraphQLError`    | They give a `GqlError` (`fromCause()` a `ResolverDefect` for a defect, as before): `instanceof GraphQLError` is false for it |
| `reportErrors((error: GraphQLError) => …)`, `ExecutionResult`          | `GqlResultError`, `GqlResult`. The errors are plain objects: no `nodes`, no `instanceof GraphQLError` |
| `onReady({ validationRules })`, to validate documents                  | `onReady({ validate })`: `validate(query)`                                                                                                                  |
| `onExecute(input, args)`                                               | `onExecute(input)`: `args.schema` is `input.schema`, and `args.variableValues` is `input.variables`. `args.contextValue` is gone: refuse from `onContext(ctx, request, operation)` instead, which can throw too |
| `onExecute`: `document.loc?.source.body`                               | `query`                                                                                                                                                     |
| `wrapExecution(request, run)`, to enter an `AsyncLocalStorage`         | Gone. Put the request's state on the context value. An `AsyncLocalStorage` of your own, entered around `handle()`, may not reach deferred work               |
| The types `ExecutionWrapper` and `MappedPayload`                       | Gone. `mapPayloadErrors` takes and gives an `IncrementalPayload` |
| `wrapSubscribe<TSource, TContext, TArgs, E>`                           | `wrapSubscribe<E>`: it takes and gives a `GratosResolver` |
| `getSchema()` returns a `GraphQLSchema`                                | It returns a `GratosSchema`, plain data: see [differences.md](./differences.md), also for directive annotations |
| `effectSchema(schema, options)`, for its effect on `schema`            | It changes nothing: serve the copy it returns |
| `jit()`, `gratos-server/jit`, an executor returned by `onExecute`      | Gone |
