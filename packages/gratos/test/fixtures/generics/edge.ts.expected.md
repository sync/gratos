# generics/edge.ts

## Input

```ts title="generics/edge.ts"
/** @gqlType */
type Page = {
  /** @gqlField */
  name: string;
};

/** @gqlType */
type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlType */
type PageConnection = {
  /** @gqlField */
  edges: Edge<Page>[];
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

type PageConnection {
  edges: [PageEdge!]
  pageInfo: PageInfo
}

type PageEdge {
  cursor: String
  node: Page
}

type PageInfo {
  endCursor: String
  hasNextPage: Boolean
  hasPreviousPage: Boolean
  startCursor: String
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

type PageConnection {
  edges: [PageEdge!]
  pageInfo: PageInfo
}

type PageEdge {
  cursor: String
  node: Page
}

type PageInfo {
  endCursor: String
  hasNextPage: Boolean
  hasPreviousPage: Boolean
  startCursor: String
}
`,
        fields: {}
    };
}
```