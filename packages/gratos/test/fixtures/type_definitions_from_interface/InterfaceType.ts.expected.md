# type_definitions_from_interface/InterfaceType.ts

## Input

```ts title="type_definitions_from_interface/InterfaceType.ts"
/** @gqlType */
export default interface SomeType {
  /** @gqlField */
  hello: string;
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