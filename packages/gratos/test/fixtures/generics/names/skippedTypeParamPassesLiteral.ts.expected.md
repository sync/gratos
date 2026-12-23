# generics/names/skippedTypeParamPassesLiteral.ts

## Input

```ts title="generics/names/skippedTypeParamPassesLiteral.ts"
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
export function connection(): Edge<
  // It's okay to pass a non-GQL type parameter here since `From` is not used in a
  // GraphQL position.
  {},
  B
> {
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
import { connection as queryConnectionResolver } from "./skippedTypeParamPassesLiteral";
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