# generics/connectionEdgeAsGeneric.ts

## Input

```ts title="generics/connectionEdgeAsGeneric.ts"
/** @gqlType */
export type Page = {
  /** @gqlField */
  name: string;
};

/** @gqlType */
type User = {
  /** @gqlField */
  pages: Connection<Edge<Page>>;
};

/** @gqlType */
type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlType */
type Connection<T extends Edge<any>> = {
  /** @gqlField */
  edges: T;
  /** @gqlField */
  pageInfo: PageInfo;
};

/** @gqlType */
type PageInfo = {
  /** @gqlField */
  hasNextPage: boolean;
  /** @gqlField */
  hasPreviousPage: boolean;
  /** @gqlField */
  startCursor: string;
  /** @gqlField */
  endCursor: string;
};
```

## Output

### SDL

```graphql
type Page {
  name: String
}

type PageEdge {
  cursor: String
  node: Page
}

type PageEdgeConnection {
  edges: PageEdge
  pageInfo: PageInfo
}

type PageInfo {
  endCursor: String
  hasNextPage: Boolean
  hasPreviousPage: Boolean
  startCursor: String
}

type User {
  pages: PageEdgeConnection
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Page {
  name: String
}

type PageEdge {
  cursor: String
  node: Page
}

type PageEdgeConnection {
  edges: PageEdge
  pageInfo: PageInfo
}

type PageInfo {
  endCursor: String
  hasNextPage: Boolean
  hasPreviousPage: Boolean
  startCursor: String
}

type User {
  pages: PageEdgeConnection
}
`,
        fields: {}
    };
}
```