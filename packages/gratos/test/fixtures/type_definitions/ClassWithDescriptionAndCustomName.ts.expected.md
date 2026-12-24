# type_definitions/ClassWithDescriptionAndCustomName.ts

## Input

```ts title="type_definitions/ClassWithDescriptionAndCustomName.ts"
/**
 * The root of all evil.
 *
 * @gqlType SomeType
 */
export default class NotQuery {
  /** @gqlField */
  hello: string;
}
```

## Output

### SDL

```graphql
"""The root of all evil."""
type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""The root of all evil."""
type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```