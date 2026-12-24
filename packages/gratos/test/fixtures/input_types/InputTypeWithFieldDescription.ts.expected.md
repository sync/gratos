# input_types/InputTypeWithFieldDescription.ts

## Input

```ts title="input_types/InputTypeWithFieldDescription.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlInput */
type MyInputType = {
  /** Sweet field! */
  someField: string;
};
```

## Output

### SDL

```graphql
input MyInputType {
  """Sweet field!"""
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
        typeDefs: `input MyInputType {
  """Sweet field!"""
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