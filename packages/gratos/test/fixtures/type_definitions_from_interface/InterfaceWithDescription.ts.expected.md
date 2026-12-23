# type_definitions_from_interface/InterfaceWithDescription.ts

## Input

```ts title="type_definitions_from_interface/InterfaceWithDescription.ts"
/**
 * The root of all evil.
 *
 * @gqlType
 */
export default interface SomeType {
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