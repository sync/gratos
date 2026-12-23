# field_definitions/ParameterPropertyFieldDeprecated.ts

## Input

```ts title="field_definitions/ParameterPropertyFieldDeprecated.ts"
/** @gqlType */
export default class SomeType {
  constructor(
    /**
     * @gqlField
     * @deprecated Don't use this
     */
    public hello: string,
  ) {}
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String @deprecated(reason: "Don't use this")
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String @deprecated(reason: "Don't use this")
}
`,
        fields: {}
    };
}
```