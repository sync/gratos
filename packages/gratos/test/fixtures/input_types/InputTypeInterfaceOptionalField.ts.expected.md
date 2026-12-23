# input_types/InputTypeInterfaceOptionalField.ts

## Input

```ts title="input_types/InputTypeInterfaceOptionalField.ts"
/** @gqlInput */
interface MyInputType {
  someField?: string;
}
```

## Output

### SDL

```graphql
input MyInputType {
  someField: String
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
`,
        fields: {}
    };
}
```