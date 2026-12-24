# generics/names/skippedTypeParam.ts

## Input

```ts title="generics/names/skippedTypeParam.ts"
/** @gqlType */
type Edge<From, To> = {
  /** @gqlField */
  node: To;
};

/** @gqlType */
type A = {
  /** @gqlField */
  a: string;
};

/** @gqlType */
type B = {
  /** @gqlField */
  b: string;
};

/** @gqlQueryField */
export function connection(): Edge<A, B> {
  return {
    node: {
      b: "b",
    },
  };
}
```

## Output

### SDL

```graphql
type A {
  a: String
}

type B {
  b: String
}

type BEdge {
  node: B
}

type Query {
  connection: BEdge
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { connection as queryConnectionResolver } from "./skippedTypeParam";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type A {
  a: String
}

type B {
  b: String
}

type BEdge {
  node: B
}

type Query {
  connection: BEdge
}
`,
        fields: {
            "Query.connection": {
                resolve() {
                    return queryConnectionResolver();
                }
            }
        }
    };
}
```