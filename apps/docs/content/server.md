# The server core

`gratos-server` is a small GraphQL-over-HTTP server. `createServer(options)` returns a server, and its `handle(request)` takes a Web `Request` and returns a `Promise<Response>`, so the server runs behind any fetch-style adapter: Effect's HTTP platform (see [The Effect layer](/docs/effect-layer)), Node's `http` through a converter, or a test that calls it directly. The core never imports `effect`.

## createServer

This site's server: the generated schema wrapped by `effectSchema`, and the plugins in their documented order.

```ts file=apps/docs/src/graphql.ts
return createServer({
  schema: effectSchema(schema, { failure, isFailure: isAppError }),
  plugins: [
    incremental(),
    trustedDocuments({ documents: options.documents }),
    // `context`: resolvers find the app's services also when the server is used without a
    // route (makeServer(...).handle(request) in a test); a route forks with its own context.
    effect({ context: services }),
    reportErrors((error) => {
      report(error);
    }),
    maskErrors(),
  ],
});
```

The options:

| Option              | Default   | What it does                                                                                                                                              |
| ------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`            | required  | What the generated `getSchema()` returns. A schema with Effect resolvers is wrapped by `effectSchema` first                                               |
| `rootValue`         | none      | The root value of every operation                                                                                                                         |
| `context`           | none      | `(request, { operation, document, params }) => Ctx`, once the operation is known. Required when `Ctx` excludes `undefined`                                |
| `plugins`           | `[]`      | The plugins, in order (see [Plugins](/docs/server-plugins))                                                                                               |
| `documentCacheSize` | 1000      | The size of the validated-document cache, keyed by the schema's generation and the query's text. Very large documents leave room for fewer                                                           |
| `maxTokens`         | 10000     | The most lexical tokens a document may have (comments not counted)                                                                                    |
| `maxQueryLength` | 65536 | The longest query a client may send as text, in characters, and the longest its fields' names may be together with its fragments written out; more is a 400. A positive safe integer, or `Infinity` for no limit. Trusted documents are not checked |
| `maxBodyBytes`      | 1 MiB     | The largest request body the core reads; a larger one gets a 413. A positive safe integer, or `Infinity` for no limit; anything else throws a `RangeError` |
| `sseHeartbeatMs`    | 30000     | A `:` comment line on an SSE stream that has sent nothing for this long, while the client reads. A positive integer, or `false` for none                  |
| `logger`            | `console` | `{ warn, error }`, for drain warnings and failing hooks. Either may be async. One that fails changes no answer: its entry goes to the console                                                                                                   |

`createServer` returns `{ handle, control }`:

```ts file=packages/gratos-server/src/core/types.ts
readonly handle: (request: Request) => Promise<Response>;
readonly control: ServerControl;
```

`control` has `schema()`, `generation()`, `replaceSchema(schema)`, `drain({ warnAfterMs })`, `draining()`, `closeStreams()` and `closingStreams()` (see [GraphQL over HTTP](/docs/server-http#streams)). `replaceSchema` starts a new generation: requests in flight finish on the schema they started with. Per request, a plugin reads `signalOf(request)` (the core's abort signal), `startOf(request)` (when `handle()` received it) and `mutationOf(request)` (a mutation's `started`, `settled` and `status`).

One Request object, one `handle()` call. Every per-request state is keyed by the Request, so never pass it to `handle()` again while an earlier call on it is in flight, a streamed body included. Parallel calls need distinct Request objects.

## Hooks, in call order

A plugin is an object of optional hooks. The hook lists are built once, at startup, so a hook no plugin defines costs nothing. The order below is for a query whose document is not cached yet: its parse and validate phases reach `onPhase` before `onContext`.

| Hook            | When                                                                                                                                                         | Sync |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| `onServer`      | Once, at startup. May replace the schema (`control.replaceSchema`)                                                                                           | no   |
| `onReady`       | Once at startup, after every `onServer` hook has settled, and on every later `replaceSchema`: gets a schema and `validate`, and throws to refuse it          | yes  |
| `onRequest`     | First, when `handle()` is called. Returning a Response answers the request                                                                                   | no   |
| `onParams`      | After the body is read, before the "no query" check. Returns replacement params, or nothing. A throw is a 400                                                | no   |
| `onPhase`       | A finished phase: parse and validate, on a cache miss                                                                                   | yes  |
| `onContext`     | After the context factory, once the operation is known, before anything executes                                                                             | no   |
| `onExecute`     | In list order until one throws, before anything executes. Throws to refuse the operation; it returns nothing                                      | yes  |
| `onResult`      | Every payload: a result, each incremental payload, each subscription event. Returns a replacement, or nothing                                                | yes  |
| `onResponse`    | Exactly once per request, on the Response before it goes to the transport, a streamed one too. Not a "stream ended" hook                                     | no   |

One more member is read once, at startup: `validationRules`, run with GraphQL's own rules on every document the cache does not hold yet.

Operations run on [gqqql](https://github.com/kitten/gqqql), a small GraphQL engine that `gratos-server` depends on, and not on graphql-js. The schema, the documents and the rules a hook deals in are gqqql's, and `gratos-server/graphql` exports what reads them: `parse`, `visit`, `Kind`, `getField`, `unwrapType`, and types such as `ValidationRule` and `Document`. A rule returns a visitor, and refuses with `context.report(message, coordinate, extensions)`.

`onReady({ schema, validate })` checks a schema (the engine's, which the server built from yours) before the server serves it. `validate(query)` checks a document as the server checks a request's on that schema, and returns its errors. At startup, a refusal throws from `createServer()` when startup is synchronous, and fails the startup when an `onServer` hook is async: the error is logged once, and every request gets a 500. After startup, `replaceSchema(next)` runs every `onReady` on `next` first; when one throws, the current schema keeps serving, and `replaceSchema` rethrows.

## Writing a plugin

A whole plugin, `readOnly()`, which refuses every mutation before it starts:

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

The rules a plugin keeps:

- **`onExecute` can only refuse.** The `onExecute` hooks run in list order, before anything executes, until one throws. A thrown `GqlError` refuses the operation. A hook cannot answer the operation: the core always runs it, and a hook that returns a function (an executor, before 0.10) fails the request. To answer without executing, return a Response from `onRequest`.
- **The body rule.** A plugin that replaces the Response in `onResponse` keeps `response.body`, reusing it or wrapping it in a pass-through stream, because body wrappers (the Effect layer's span end) depend on it. `serverTiming()` is the reference:

  ```ts file=packages/gratos-server/src/plugins/serverTiming.ts
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  ```

- **State for a request** goes on the context value, or in a `WeakMap` keyed by the Request, which the request's hooks receive.

The answers the core gives, status by status, are in [GraphQL over HTTP](/docs/server-http); the plugins that ship with it are in [Plugins](/docs/server-plugins).
