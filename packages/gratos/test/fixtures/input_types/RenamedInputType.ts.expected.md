# input_types/RenamedInputType.ts

## Input

```ts title="input_types/RenamedInputType.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlInput OtherName */
type MyInputType = {
  someField: string;
};
```

## Output

### SDL

```graphql
input OtherName {
  someField: String!
}

type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input OtherName {
  someField: String!
}

type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```