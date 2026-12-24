# field_definitions/ParameterPropertyFieldWithDescription.ts

## Input

```ts title="field_definitions/ParameterPropertyFieldWithDescription.ts"
/** @gqlType */
export default class SomeType {
  constructor(
    /**
     * Greet the world!
     * @gqlField
     */
    public hello: string,
  ) {}
}
```

## Output

### SDL

```graphql
type SomeType {
  """Greet the world!"""
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  """Greet the world!"""
  hello: String
}
`,
        fields: {}
    };
}
```