# generics/genericReferencedMoreThanOnce.ts

## Input

```ts title="generics/genericReferencedMoreThanOnce.ts"
/** @gqlType */
type Err = {
  __typename: "Err";
  /** @gqlField */
  message: string;
};

/** @gqlUnion */
type Result<T> = T | Err;

/** @gqlType */
export type Page = {
  __typename: "Page";
  /** @gqlField */
  name: string;
};

/** @gqlType */
export type SomeType = {
  /** @gqlField */
  pageResult: Result<Page>;
  /** @gqlField */
  alsoPageResult: Result<Page>;
};
```

## Output

### SDL

```graphql
union PageResult = Err | Page

type Err {
  message: String
}

type Page {
  name: String
}

type SomeType {
  alsoPageResult: PageResult
  pageResult: PageResult
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `union PageResult = Err | Page

type Err {
  message: String
}

type Page {
  name: String
}

type SomeType {
  alsoPageResult: PageResult
  pageResult: PageResult
}
`,
        fields: {}
    };
}
```