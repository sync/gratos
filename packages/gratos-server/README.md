# gratos-server

A small GraphQL-over-HTTP server core: `createServer(options).handle(request)` takes a Web
`Request` and returns a `Promise<Response>`, so it runs behind any fetch-style adapter. It has a
plugin system and ships the plugins the example uses (`apq()`, `incremental()`, `reportErrors()`,
`maskErrors()`, `serverTiming()`, `maxDepth()`, `readOnly()`), and `trustedDocuments()`, which
runs only the persisted documents a compiler wrote (Relay's `persistConfig`), read from a
top-level `documentId`. The core never imports `effect`; the Effect layer is the
`gratos-server/effect` entry.

The documentation is at [gratos.dev](https://gratos.dev/docs/server).

```sh
npm install gratos-server
npm install effect   # for the Effect layer (/effect)
```

Its GraphQL engine, [gqqql](https://github.com/kitten/gqqql), is its only dependency (the `@gqqql/*`
packages); it does not use graphql-js. `effect` is an optional peer: install it only for `gratos-server/effect`.
`gratos-server/graphql` has what a validation rule needs to read documents and schemas. The package is ESM only and needs Node 26.13 or
later.

- [The server core](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/server.md):
  `createServer` and its options, the hooks in call order, the HTTP matrix, the plugins and their
  order.
- [Effect resolvers and the Effect layer](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/effect.md):
  `effectSchema`, `effect()`, `effectRoute` and `effectRouteLayer`, `runInRequest`, `makeGuard`,
  and the contracts to know.
- [How Gratos differs from Grats](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/differences.md).

The two entries:

```ts file=examples/orders/src/graphql.ts
import {
  apq,
  createServer,
  gqlError,
  incremental,
  maskErrors,
  maxDepth,
  reportErrors,
  serverTiming,
} from "gratos-server";
import type { GqlResultError, GratosSchema, Server } from "gratos-server";
import { effect, effectRouteLayer, effectSchema, runInRequest } from "gratos-server/effect";
```

What `createServer` takes beyond the schema, the context and the plugins (`maxBodyBytes`,
`sseHeartbeatMs` for the GraphQL-over-SSE heartbeat, default 30 s, `false` for none, and the
rest), and every hook a plugin may define (`onReady` among them, which checks each schema before
the server serves it), and `control` (`drain()` for mutations, `closeStreams()` to end
subscriptions for a deploy) are in the server core's page above.

The contract itself is [`src/core/types.ts`](https://github.com/sync/gratos/blob/main/packages/gratos-server/src/core/types.ts):
its comments are the full reference, and
[`examples/orders`](https://github.com/sync/gratos/tree/main/examples/orders) is the working app.
