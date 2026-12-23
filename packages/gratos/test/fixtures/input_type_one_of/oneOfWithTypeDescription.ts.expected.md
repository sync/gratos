# input_type_one_of/oneOfWithTypeDescription.ts

## Input

```ts title="input_type_one_of/oneOfWithTypeDescription.ts"
/**
 * A popular way to greet someone.
 *
 * @gqlInput
 */
export type Greeting = { firstName: string } | { lastName: string };
```

## Output

### SDL

```graphql
"""A popular way to greet someone."""
input Greeting @oneOf {
  firstName: String
  lastName: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""A popular way to greet someone."""
input Greeting @oneOf {
  firstName: String
  lastName: String
}
`,
        fields: {}
    };
}
```