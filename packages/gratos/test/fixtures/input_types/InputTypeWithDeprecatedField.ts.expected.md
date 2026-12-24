# input_types/InputTypeWithDeprecatedField.ts

## Input

```ts title="input_types/InputTypeWithDeprecatedField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlInput */
type MyInputType = {
  /** Sweet field!
   * @deprecated Sweet, but stale
   */
  someField?: string;
};
```

## Output

### SDL

```graphql
input MyInputType {
  """Sweet field!"""
  someField: String @deprecated(reason: "Sweet, but stale")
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
  someField: String @deprecated(reason: "Sweet, but stale")
}

type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```