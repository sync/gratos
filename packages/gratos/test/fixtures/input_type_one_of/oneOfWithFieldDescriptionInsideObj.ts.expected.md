# input_type_one_of/oneOfWithFieldDescriptionInsideObj.ts

## Input

```ts title="input_type_one_of/oneOfWithFieldDescriptionInsideObj.ts"
// Known issue, descriptions are not parsed?

/**
 * @gqlInput
 */
export type Greeting =
  | {
      /** First Name */
      firstName: string;
    }
  | {
      /** Last Name */
      lastName: string;
    };
```

## Output

### SDL

```graphql
input Greeting @oneOf {
  """First Name"""
  firstName: String
  """Last Name"""
  lastName: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input Greeting @oneOf {
  """First Name"""
  firstName: String
  """Last Name"""
  lastName: String
}
`,
        fields: {}
    };
}
```