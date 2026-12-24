# generics/defineFieldOnGeneric.ts

## Input

```ts title="generics/defineFieldOnGeneric.ts"
/** @gqlType */
type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlType */
type Page = {
  /** @gqlField */
  title: string;
};

/**
 * Re-expose title directly on the edge
 * @gqlField */
export function title(edge: Edge<Page>): string {
  return edge.node.title;
}
```

## Output

### SDL

```graphql
type Page {
  title: String
}

type PageEdge {
  cursor: String
  node: Page
  """Re-expose title directly on the edge"""
  title: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { title as pageEdgeTitleResolver } from "./defineFieldOnGeneric";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Page {
  title: String
}

type PageEdge {
  cursor: String
  node: Page
  """Re-expose title directly on the edge"""
  title: String
}
`,
        fields: {
            "PageEdge.title": {
                resolve(source) {
                    return pageEdgeTitleResolver(source);
                }
            }
        }
    };
}
```