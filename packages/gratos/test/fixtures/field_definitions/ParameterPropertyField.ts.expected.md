# field_definitions/ParameterPropertyField.ts

## Input

```ts title="field_definitions/ParameterPropertyField.ts"
/** @gqlType */
export default class SomeType {
  constructor(
    /** @gqlField */
    public hello: string,
  ) {}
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