# generics/multiparamGeneric.ts

## Input

```ts title="generics/multiparamGeneric.ts"
/** @gqlUnion */
type Result<V, E> = V | E;

/** @gqlType */
type Err = {
  __typename: "Err";
  /** @gqlField */
  error: string;
};

/** @gqlType */
type Page = {
  __typename: "Page";
  /** @gqlField */
  title: string;
};

/** @gqlType */
type Query = unknown;

/** @gqlField */
export function pageResult(_: Query): Result<Page, Err> {
  return { title: "Hello", __typename: "Page" };
}
```

## Output

### SDL

```graphql
union PageErrResult = Err | Page

type Err {
  error: String
}

type Page {
  title: String
}

type Query {
  pageResult: PageErrResult
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { pageResult as queryPageResultResolver } from "./multiparamGeneric";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `union PageErrResult = Err | Page

type Err {
  error: String
}

type Page {
  title: String
}

type Query {
  pageResult: PageErrResult
}
`,
        fields: {
            "Query.pageResult": {
                resolve(source) {
                    return queryPageResultResolver(source);
                }
            }
        }
    };
}
```