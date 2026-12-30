---
name: gratos
description: Build GraphQL APIs with Gratos, which generates the schema from docblock-tagged TypeScript (`@gqlType`, `@gqlField`, `@gqlQueryField`…), resolves fields with `Effect.Effect` and `Stream.Stream`, and serves them with `gratos-server`. Use when writing or changing Gratos models or resolvers, the `gratos` key of a tsconfig, the `gratos` CLI or `gratos dev`, or a `gratos-server` setup (`createServer`, its plugins, `effectSchema`, `effectRouteLayer`, `makeGuard`), and when moving a project from Grats to Gratos.
---

# Gratos

Gratos builds a GraphQL schema from the TypeScript you already write. You tag classes, types and
functions with docblock tags, and the `gratos` CLI writes two files: the schema as SDL, and
`schema.ts`, the schema with every resolver wired to your code, as plain data. Resolvers may return
an `Effect.Effect`, or a `Stream.Stream` for a subscription. `gratos-server` serves the schema
over HTTP, and its Effect layer, `gratos-server/effect`, runs every resolver in its request's
fiber context. Gratos is [Grats](https://grats.capt.dev) v0.0.36 on TypeScript 7, taught to read
Effect.

## Read the reference first

This skill is the map. The full reference ships inside the `gratos` package, matching the
installed version. Read it before you change anything it covers:

- `node_modules/gratos/llm-docs/gratos/effect.md`: the return types the compiler accepts, the
  Effect layer (`effectSchema`, `effect()`, `effectRouteLayer`, `runInRequest`, `makeGuard`),
  its contracts, testing, and the dev loop. Read it before writing an Effect resolver.
- `node_modules/gratos/llm-docs/gratos/server.md`: `createServer` and its options, the plugin
  hooks in call order, errors, the HTTP matrix, the incremental formats, the shipped plugins and
  their order, trusted documents, shutdown, and what to change when upgrading ("Upgrading to …",
  one section per version that needs it).
- `node_modules/gratos/llm-docs/gratos/differences.md`: what Gratos renamed, removed and added
  relative to Grats.

When the package is not installed yet, the same files are in
[the repository](https://github.com/sync/gratos/tree/main/packages/gratos/llm-docs/gratos).
Each docblock tag has its own page at `https://gratos.dev/docs/<page>`: start from
[docblock-tags](https://gratos.dev/docs/docblock-tags), and see
[configuration](https://gratos.dev/docs/configuration) for every option.

Code blocks below tagged `file=<path>` quote that file of the Gratos repository (its example app,
`examples/orders`, and the docs site's samples), and the repository's tests fail when they stop
matching. Use them as patterns, and adapt the names and paths to the project at hand.

## Set up a project

Gratos needs Node 26.13 or later and is ESM only. `gratos` is the compiler and CLI, so it is a
development dependency; nothing of it runs in production. The two packages share one version.
Gratos is built on Effect 4 (`effect` and `@effect/platform-node` `^4.2.1`, the packages' peers):
write Effect 4 APIs, not Effect 3's.

```sh
npm install --save-dev gratos
npm install gratos-server effect @effect/platform-node
```

The compiler reads its options from the `gratos` key of a `tsconfig.json`: where to write the
SDL (`graphqlSchema`) and the executable schema (`tsSchema`), and how the generated file imports
your modules (`".ts"` when Node runs the TypeScript directly, with `allowImportingTsExtensions`;
`".js"` when it is compiled).

```json file=apps/docs/content/samples/first-type/tsconfig.json
{
  "compilerOptions": {
    "target": "esnext",
    "lib": ["esnext"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "types": ["node"],
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true
  },
  "include": ["*.ts"],
  "gratos": {
    "graphqlSchema": "./generated/schema.graphql",
    "tsSchema": "./generated/schema.ts",
    "importModuleSpecifierEnding": ".ts",
    "schemaHeader": null
  }
}
```

Every field is nullable by default (`nullableByDefault`). With `"strictSemanticNullability": true`
as well, fields stay nullable, and one whose TypeScript type is non-nullable also gets
`@semanticNonNull`, for error-handling clients. A field marked `@killsParentOnException` is
non-null (`!`). Package scripts regenerate the files, and CI checks that they are current:

```json file=examples/orders/package.json
    "codegen": "gratos --tsconfig src/tsconfig.json",
    "codegen:check": "gratos --check --tsconfig src/tsconfig.json",
```

`gratos --check` writes nothing and exits 1 when a generated file is missing or stale.
`gratos dev --tsconfig <path> <entry>` is the live-reload loop: it regenerates the schema on each
save and runs `<entry>` with `GRATOS_DEV=1`. The app reloads in the same process only when the
entry serves it through `serveDev` from the lazy `gratos/dev` entry, importing the app module
dynamically and nowhere else, as the example's server does:

```ts file=examples/orders/src/server.ts
const appLayer = dev
  ? Layer.unwrap(
      Effect.promise(() => import("gratos/dev")).pipe(
        Effect.map((gratos) =>
          gratos.serveDev({
            app: new URL("app.ts", import.meta.url),
            layer: (entry: { readonly app: typeof app }) => entry.app({ tracing }),
          }),
        ),
      ),
    )
  : Layer.unwrap(
      Effect.promise(() => import("./app.ts")).pipe(Effect.map((entry) => entry.app({ tracing }))),
    );
```

That dynamic import also keeps the compiler out of a production start. "The dev loop" in
`effect.md` has the details.

## Add a field

A new field is one tagged declaration and one `gratos` run. Nothing registers it.

1. **Write** a tagged class, type, method or function. The tag names the GraphQL construct.
2. **Generate**: run `gratos` (or keep `gratos dev` running). Never edit the generated files;
   commit them, and fix the models instead.
3. **Wire nothing**: `effectSchema` wraps every resolver of the schema once, at startup.
4. **Guard** the field once, if the app has a guard.
5. **Test** the resolver as a plain Effect with a fake layer.

The tags, each on a `/** … */` docblock (two asterisks):

| Tag                                                            | Marks                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `@gqlType`                                                     | a class, interface or type alias as an object type                                 |
| `@gqlField`                                                    | a property or method as a field, or a function whose first parameter is its parent |
| `@gqlQueryField`, `@gqlMutationField`, `@gqlSubscriptionField` | a function as a root field                                                         |
| `@gqlInterface`, `@gqlUnion`, `@gqlEnum`, `@gqlScalar`         | the matching schema type                                                           |
| `@gqlInput`                                                    | an input object; on a union of one-property object literals, a `@oneOf` input      |
| `@gqlContext`                                                  | the context type resolvers receive, or a function deriving one from it             |
| `@gqlDirective`, `@gqlAnnotate`                                | a directive definition, and a directive on an element                              |

The docblock's text becomes the description. `Int`, `Float` and `ID` are type aliases: import
them with `import type` from `gratos`. `string` is `String`, `boolean` is `Boolean`. An optional
argument is typed `arg?: T | null` (the server may pass `null` or nothing), unless it has a
default value. A whole model, as a class:

```ts file=apps/docs/content/samples/first-type/User.ts
import type { Int } from "gratos";

/** A person using the app. @gqlType */
export class User {
  /** @gqlField */
  readonly name: string;
  /** @gqlField */
  readonly age: Int;

  constructor(name: string, age: Int) {
    this.name = name;
    this.age = age;
  }

  /** Greets them by name. @gqlField */
  greeting(): string {
    return `Hello, ${this.name}!`;
  }
}

/** The signed-in user. @gqlQueryField */
export function viewer(): User {
  return new User("Ada", 36);
}
```

When a tag is wrong, the compiler says so and suggests the fix: let its diagnostics guide you.

## Effect resolvers

| A resolver returns                                | The field's type        | Where                                   |
| ------------------------------------------------- | ----------------------- | --------------------------------------- |
| `Effect.Effect<A, E, R>`                          | `A`, like `Promise<A>`  | any field except a `Subscription` field |
| `Stream.Stream<A, E, R>`                          | `A`, one event per item | a `Subscription` field only             |
| `A`, `Promise<A>`                                 | `A`                     | any field except a `Subscription` field |
| `AsyncIterable<A>` or `Promise<AsyncIterable<A>>` | `A`, one event per item | a `Subscription` field                  |
| `AsyncIterable<A>` or `Promise<AsyncIterable<A>>` | `[A]`, a list           | any other field                         |

The compiler's rules:

- **Write the qualified names**, `Effect.Effect` and `Stream.Stream`, from
  `import { Effect, Stream } from "effect"`. A bare `Effect<A>` imported from `effect`, or a
  renamed import (`import { Effect as Fx }`), is an error.
- **The Effect is the outermost wrapper.** `Effect.Effect<Promise<A>>`,
  `Promise<Effect.Effect<A>>`, an array of Effects and an Effect around a Stream are errors.
- **A subscription returns the `Stream.Stream` itself**, never an Effect of one. A source that
  needs setup is a Stream built from it, such as `ctx.guardStream({ stream: Effect.gen(…) })`.
- **No Effect or Stream in an input position**: not on an argument, an input field, or a
  derived-context (`@gqlContext` function) return type.

The request context is the type tagged `@gqlContext`, found by its type wherever it appears in
the parameters (after the parent, which a standalone `@gqlField` function always takes first);
the arguments are passed positionally, in your parameter order. The example's
context carries the guards, built by `makeGuard` from `gratos-server/effect` in the context
factory:

```ts file=examples/orders/src/models/context.ts
/** @gqlContext */
export interface Ctx {
  /** The signed-in user's session; undefined for a guest. */
  readonly session: Session | undefined;
  readonly guard: Guard<AppError>["guard"];
  readonly guardStream: Guard<AppError>["guardStream"];
}

/** The context of a request with `session` (a guest's when undefined). */
export const contextFor = (session: Session | undefined, headers?: Headers): Ctx => {
  const scopes = new Set(session?.scopes);
  const { guard, guardStream } = makeGuard<AppError>({
    authorize: (required) => required.scopes.every((scope) => scopes.has(scope)),
    refuse: () => new Forbidden(),
    headers,
  });
  return { session, guard, guardStream };
};
```

A query field that uses it:

```ts file=examples/orders/src/models/User.ts
/** A user, by id. @gqlQueryField */
export function user(ctx: Ctx, id: ID): Effect.Effect<User, AppError, Services> {
  return ctx.guard({
    scopes: ["USER"],
    effect: Effect.gen(function* () {
      const api = yield* Api;
      return new User(yield* api.user_get({ id }));
    }),
  });
}
```

And a subscription, guarded with `guardStream`, which gets the setup Effect:

```ts file=examples/orders/src/models/Order.ts
/** One order as it is now, then each change to it. @gqlSubscriptionField */
export function orderChanged(ctx: Ctx, id: ID): Stream.Stream<Order, AppError, Services> {
  return ctx.guardStream({
    scopes: ["USER"],
    // The setup Effect itself, not Stream.unwrap of it: the guard bounds only the setup (the
    // order must exist), never the stream's lifetime. When the client leaves, the encoder calls
    // return(), and the Stream's scope closes its bus subscription.
    stream: Effect.gen(function* () {
```

Rules for every resolver:

- **Return the Effect.** Never call `Effect.runPromise` inside a resolver: that starts a new root
  fiber outside the request's services, trace, timeout and abort.
- **Fail with a tagged error** from the app's error union, and add each new tag to that union.
  An exhaustive `Match` in the failure mapper then fails the type check until the tag is mapped.
- **Guard once** per field: `ctx.guard` checks the scopes and sets the query timeout. A
  mutation is never interrupted.
- **Keep resources in Layers**, never in a module's top level or lazily inside a resolver, so a
  shutdown or a dev reload releases them.

## Serve the schema

Each entry point exports its own part: the core and its plugins come from `gratos-server` (which
never imports `effect`), the Effect layer from `gratos-server/effect`:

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

`createServer` takes the schema the generated `schema.ts` exports as `getSchema()` (a
`GratosSchema`, plain data; not a graphql-js `GraphQLSchema`), a context factory and the plugins. With Effect resolvers, wrap the schema in
`effectSchema` first, with the app's failure mapper and a type guard for its failure type
(`isFailure`):

```ts file=examples/orders/src/graphql.ts
export const failure = Match.type<AppError>().pipe(
  Match.tagsExhaustive({
    NotFound: (error) => gqlError(`${error.what} not found`, 404, { code: "NOT_FOUND" }),
    Forbidden: () => gqlError("Forbidden", 403, { code: "FORBIDDEN" }),
  }),
);
```

```ts file=examples/orders/src/graphql.ts
return createServer<Ctx>({
  schema: effectSchema(schema, { failure, isFailure: isAppError }),
  context: async (request) => {
    // Same fiber context and span as the route.
    const session = await runInRequest(request, Session.read(request), services);
    return contextFor(session, request.headers);
  },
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
});
```

To fail with an error the client may read, throw `gqlError(message, status, extensions)` or
`new GqlError(message, { extensions })` from `gratos-server`: `maskErrors()` hides every other one,
graphql-js' `GraphQLError` included.

A server that takes any query needs limits on depth, `@defer`s, list lengths and cost; one whose
clients you all write is safer with `trustedDocuments()` (`server.md`, "A server that takes any
query"). A query sent as text is refused over 65,536 characters (400, `QUERY_TOO_LONG`) unless
`createServer({ maxQueryLength })` says otherwise.

Plugin order matters: `apq()` first; `reportErrors()` before `maskErrors()`, so the report sees
the unmasked errors. On Effect's HTTP platform, `effectRouteLayer(server)` serves `/graphql` as a
Layer whose finalizer drains in-flight mutations on shutdown; build one server per layer. Without
Effect, `server.handle(request)` takes a Web `Request` and returns a `Promise<Response>`, so any
fetch-style adapter can serve it.

One endpoint answers everything, over POST only (any other method gets a 405). A subscription
needs no extra plugin or WebSocket server: it goes out as GraphQL over SSE to a client that sends
`Accept: text/event-stream`. The `incremental()` plugin adds `@defer` and `@stream` to a
generated schema; their results go out as `multipart/mixed`, in the format the Accept header
asks for (`server.md`, "The incremental format"). Apollo Client 4 needs
`incrementalHandler: new GraphQL17Alpha9Handler()`.

The server runs on its own engine, not on graphql-js: a validation rule, or a hook that reads a
document or the schema, imports `parse`, `visit`, `Kind` and the types from
`gratos-server/graphql` (`server.md`, "Validation rules").

## Test a resolver

A resolver is a plain Effect: provide a fake layer and run it, with no schema, server or HTTP.

```ts file=examples/orders/test/resolvers.test.ts
it.effect("a guest cannot cancel an order", () =>
  Effect.gen(function* () {
    // The guard's refusal is an Exit: no fiber, no span, nothing of the Effect runs.
    const exit = yield* cancelOrder(guestCtx(), "o-1").pipe(
      Effect.provide(FakeApi.layer),
      Effect.exit,
    );

    expect(exit).toEqual(Exit.fail(new Forbidden()));
  }),
);
```

To compare a typed failure that crossed a span, see "Testing" in `effect.md`.

## Coming from Grats

- The package, the binary and the config key are all `gratos`: depend on `gratos`, run `gratos`,
  and rename the tsconfig's `grats` key to `gratos` (a `grats` key is an error). Import `Int`,
  `Float`, `ID`, `GqlInfo` and `GqlScalar` with `import type` from `gratos`.
- `getSchema()` returns plain data: `typeDefs`, and `fields` and `directives` keyed by coordinate
  (`"Query.users"`). Directive annotations are in `schema.directives`, not in graphql-js
  `extensions`: a permission check that still reads `extensions.grats` guards nothing, and gives no
  error. To act on them, loop over `schema.directives`, replace entries in a copy of
  `schema.fields` (a plain property has no entry, so wrap `source[name]`), and serve that copy.
- `GqlInfo` is Gratos' own type: `signal`, `path` (an array), `variables`, `operationType`, and
  `selection` (`info.selection.has("customer")`) instead of graphql-js' `fieldNodes`. A custom
  scalar has `serialize` and `parseValue`, and no `parseLiteral`: literals reach `parseValue` too.
- `--watch`, `--fix`, `locate` and the editor plugin are gone. Use `gratos dev` for the loop and
  `gratos --check` in CI.
- `differences.md` (above) has the full list.

## Pitfalls

- The generated files are stale after a model change until `gratos` runs: `gratos --check` fails
  in CI.
- `@defer` and `@stream` are rejected on mutations.
- Return a field's own type: a numeric string for an `Int`, or a `Date` for a `String`, is an error
  on the field, not a conversion.
- Pass each `Request` object to `handle()` once. Every per-request state is keyed by it.
- A layer that holds something exclusive (its own port, a file lock) fails on every second
  reload under `gratos dev`: run that app with `gratos dev --restart`.
