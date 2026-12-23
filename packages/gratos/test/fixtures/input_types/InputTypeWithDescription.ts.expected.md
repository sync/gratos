# input_types/InputTypeWithDescription.ts

## Input

```ts title="input_types/InputTypeWithDescription.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/**
 * Check out this great input!
 * @gqlInput
 */
type MyInputType = {
  someField: string;
};
```

## Output

### SDL

```graphql
"""Check out this great input!"""
input MyInputType {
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
        typeDefs: `"""Check out this great input!"""
input MyInputType {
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