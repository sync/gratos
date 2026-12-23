# type_definitions_from_interface/RenamedType.ts

## Input

```ts title="type_definitions_from_interface/RenamedType.ts"
/**
 * @gqlType SomeType
 */
interface MyInterface {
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