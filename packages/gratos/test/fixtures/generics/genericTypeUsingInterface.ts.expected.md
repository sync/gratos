# generics/genericTypeUsingInterface.ts

## Input

```ts title="generics/genericTypeUsingInterface.ts"
/** @gqlType */
type Page = {
  /** @gqlField */
  name: string;
};

/** @gqlType */
export interface Edge<T> {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
}

/** @gqlType */
type Query = unknown;

/** @gqlField */
export function createEdge(_: Query): Edge<Page> {
  return { node: { name: "My Page" }, cursor: "cursor" };
}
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

type Query {
  createEdge: PageEdge
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { createEdge as queryCreateEdgeResolver } from "./genericTypeUsingInterface";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Page {
  name: String
}

type PageEdge {
  cursor: String
  node: Page
}

type Query {
  createEdge: PageEdge
}
`,
        fields: {
            "Query.createEdge": {
                resolve(source) {
                    return queryCreateEdgeResolver(source);
                }
            }
        }
    };
}
```