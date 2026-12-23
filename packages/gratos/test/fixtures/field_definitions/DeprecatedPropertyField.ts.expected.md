# field_definitions/DeprecatedPropertyField.ts

## Input

```ts title="field_definitions/DeprecatedPropertyField.ts"
/** @gqlType */
export default class SomeType {
  /**
   * @gqlField
   * @deprecated Use something else.
   */
  hello: string;
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String @deprecated(reason: "Use something else.")
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String @deprecated(reason: "Use something else.")
}
`,
        fields: {}
    };
}
```