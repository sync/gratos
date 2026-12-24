# generics/scalarPassedAsNonGqlGenericArg.ts

## Input

```ts title="generics/scalarPassedAsNonGqlGenericArg.ts"
/** @gqlType */
type Wrapper<T> = {
  /** @gqlField */
  value: string;
};

/** @gqlType */
type OtherType = {
  /** @gqlField */
  wrapper: Wrapper<string>;
};
```

## Output

### SDL

```graphql
type OtherType {
  wrapper: Wrapper
}

type Wrapper {
  value: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type OtherType {
  wrapper: Wrapper
}

type Wrapper {
  value: String
}
`,
        fields: {}
    };
}
```