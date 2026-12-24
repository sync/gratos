# field_values/OptionalProperty.ts

## Input

```ts title="field_values/OptionalProperty.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello?: string;
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```