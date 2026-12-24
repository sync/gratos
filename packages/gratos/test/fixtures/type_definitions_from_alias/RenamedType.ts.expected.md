# type_definitions_from_alias/RenamedType.ts

## Input

```ts title="type_definitions_from_alias/RenamedType.ts"
/**
 * @gqlType SomeType
 */
type MyAlias = {
  /** @gqlField */
  hello: string;
};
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