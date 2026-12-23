# type_definitions_from_interface/InterfaceWithDescriptionAndCustomName.ts

## Input

```ts title="type_definitions_from_interface/InterfaceWithDescriptionAndCustomName.ts"
/**
 * The root of all evil.
 *
 * @gqlType SomeType
 */
export default interface NotQuery {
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