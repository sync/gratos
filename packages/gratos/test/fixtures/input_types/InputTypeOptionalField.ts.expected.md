# input_types/InputTypeOptionalField.ts

## Input

```ts title="input_types/InputTypeOptionalField.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlInput */
type MyInputType = {
  someField?: string;
};
```

## Output

### SDL

```graphql
input MyInputType {
  someField: String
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
  someField: String
}

type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```