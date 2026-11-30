# Context

Besides the [arguments](/docs/arguments), each resolver method or function may also read a [context value](https://graphql.org/learn/execution/#root-fields--resolvers). Context is the standard way to inject dependencies into GraphQL resolvers. Typically the context value is an object that holds the current request, information about the user who sent it, a database connection, and per-request caches, such as [DataLoaders](https://github.com/graphql/dataloader).

To define the context object's type, put the `@gqlContext` tag directly above its type definition.

## Consuming context values in resolvers

Gratos detects every resolver parameter typed with the `@gqlContext` type, and passes the context object to the resolver in that position:

```ts file=apps/docs/content/samples/context-consume/me.ts
/** @gqlContext */
type GQLCtx = {
  req: Request;
  userID: string;
  db: Database;
};

/** @gqlQueryField */
export function me(ctx: GQLCtx): User {
  return ctx.db.users.getById(ctx.userID);
}

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

type Database = {
  users: { getById(id: string): User };
};
```

```graphql file=apps/docs/content/samples/context-consume/generated/schema.graphql
type Query {
  me: User
}

type User {
  name: String
}
```

> **TIP:**
> Unlike `graphql-js`, Gratos does not require the context object to be a specific positional argument of the resolver. Put it anywhere in the parameter list, as long as its type is the one annotated with `@gqlContext`.

## Derived context values

Some context values are expensive to create, or used by a few resolvers only. For these, define a _derived context_: a function that produces a context value. It may read other context values as its arguments, derived ones included.

Once a derived context is defined, the type it returns is a new context type. **Any resolver parameter of this type receives the value the derived context function returns.**

```ts file=apps/docs/content/samples/context-derived/me.ts
type DB = {
  selectUser(): { name: string };
  /*...*/
};

/** @gqlContext */
type Ctx = { db: DB };

/** @gqlContext */
export function getDb(ctx: Ctx): DB {
  return ctx.db;
}

/**
 * A field which reads a derived context. Gratos will invoke the above `getDb`
 * function and pass it to this resolver function.
 *
 * @gqlQueryField */
export function me(db: DB): string {
  return db.selectUser().name;
}
```

```graphql file=apps/docs/content/samples/context-derived/generated/schema.graphql
type Query {
  """
  A field which reads a derived context. Gratos will invoke the above `getDb`
  function and pass it to this resolver function.
  """
  me: String
}
```

A derived context function is called separately for each resolver that reads its value. To reuse the result across resolvers, memoize it:

```ts file=apps/docs/content/samples/context-derived-cached/me.ts
class DB {
  selectUser(): { name: string } {
    return { name: "Alice" };
  }
}

/** @gqlContext */
type Ctx = {};

// A derived context resolver cached using a WeakMap to ensure the value is
// computed at most once per request.

const DB_CACHE = new WeakMap<Ctx, DB>();

/** @gqlContext */
export function getDb(ctx: Ctx): DB {
  if (!DB_CACHE.has(ctx)) {
    DB_CACHE.set(ctx, new DB());
  }
  return DB_CACHE.get(ctx)!;
}

/**
 * @gqlQueryField */
export function me(db: DB): string {
  return db.selectUser().name;
}
```

```graphql file=apps/docs/content/samples/context-derived-cached/generated/schema.graphql
type Query {
  me: String
}
```

A derived context function cannot return an `Effect.Effect` or a `Stream.Stream`: Gratos reports an error. An Effect resolver reads its dependencies as Effect services instead, which the server's Effect layer provides for each request (see [Effect resolvers](/docs/effect)).

## Constructing your root context object

How you construct your context object depends on your GraphQL server. With `gratos-server`, the server's `context` option builds it for each request (see [The server core](/docs/server)).

> **CAUTION:**
> Gratos ensures that every resolver expects the same annotated root context type, but it cannot ensure that the root context value you construct matches that type. **It is up to you to construct your root context value correctly and pass it to the GraphQL executor.**

Adapted from Grats' [Context](https://grats.capt.dev/docs/docblock-tags/context) page (MIT).
