# input_type_one_of/oneOfFieldTypeList.ts

## Input

```ts title="input_type_one_of/oneOfFieldTypeList.ts"
/**
 * @gqlInput
 */
export type Greeting = { firstName: string } | { lastName: Array<string> };
```

## Output

### SDL

```graphql
input Greeting @oneOf {
  firstName: String
  lastName: [String!]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input Greeting @oneOf {
  firstName: String
  lastName: [String!]
}
`,
        fields: {}
    };
}
```