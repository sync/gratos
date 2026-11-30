# Connection spec

The [Connection spec](https://relay.dev/graphql/connections.htm) is an opinionated specification of a convention for exposing a paginated list of items in a GraphQL schema. Smart clients like [Relay](https://relay.dev) use it to handle pagination for you.

Connections are sometimes called "Relay connections", but they are not specific to Relay: they are a best practice for any GraphQL API.

Most applications are built around lists of data, so a consistent way to read paginated lists lets clients build helpful, optimized abstractions for infinite scrolling, pagination, preloading and more.

> **TIP:**
> **When possible, model list fields as connections**, even if your server does not paginate yet. You can then add pagination later without breaking clients.
>
> The npm library `graphql-relay` provides helpful functions that implement simple connection fields, even from plain arrays.

## Example connection

Gratos' support for [generic types](/docs/generics-guide) is a perfect fit for connections. Here is a generic, reusable `Connection` type. Feel free to copy these reusable types into your own code base.

```ts file=apps/docs/content/samples/connection-spec/users.ts
import type { Int } from "gratos";

/** @gqlQueryField */
export function users(args: {
  first?: Int | null;
  after?: string | null;
  last?: Int | null;
  before?: string | null;
}): Connection<User> {
  const users = [{ name: "John" }];
  return connectionFromArray(users, args);
}

/** --- Reusable Connection Types --- */

/** @gqlType */
export type Connection<T> = {
  /** @gqlField */
  edges: Edge<T>[];
  /** @gqlField */
  pageInfo: PageInfo;
};

/** @gqlType */
export type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlType */
export type PageInfo = {
  /** @gqlField */
  startCursor: string | null;
  /** @gqlField */
  endCursor: string | null;
  /** @gqlField */
  hasNextPage: boolean;
  /** @gqlField */
  hasPreviousPage: boolean;
};

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

// This function can be found in the module `graphql-relay`.
// Extracted here for example purposes.
declare function connectionFromArray<T>(
  data: ReadonlyArray<T>,
  args: {
    first?: Int | null;
    after?: string | null;
    last?: Int | null;
    before?: string | null;
  },
): Connection<T>;
```

```graphql file=apps/docs/content/samples/connection-spec/generated/schema.graphql
type PageInfo {
  endCursor: String
  hasNextPage: Boolean
  hasPreviousPage: Boolean
  startCursor: String
}

type Query {
  users(after: String, before: String, first: Int, last: Int): UserConnection
}

type User {
  name: String
}

type UserConnection {
  edges: [UserEdge!]
  pageInfo: PageInfo
}

type UserEdge {
  cursor: String
  node: User
}
```

> **INFO:**
> For connections served by Effect resolvers, a `Node` interface, and Relay reading them, see this site's [Relay](/docs/relay#connections) guide.

Adapted from Grats' [Connection Spec](https://grats.capt.dev/docs/guides/connection-spec) page (MIT).
