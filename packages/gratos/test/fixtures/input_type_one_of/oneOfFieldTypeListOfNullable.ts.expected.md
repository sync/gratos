# input_type_one_of/oneOfFieldTypeListOfNullable.ts

## Input

```ts title="input_type_one_of/oneOfFieldTypeListOfNullable.ts"
/**
 * @gqlInput
 */
export type Greeting =
  | { firstName: string }
  | { lastName: Array<string | null> };
```

## Output

### SDL

```graphql
input Greeting @oneOf {
  firstName: String
  lastName: [String]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input Greeting @oneOf {
  firstName: String
  lastName: [String]
}
`,
        fields: {}
    };
}
```