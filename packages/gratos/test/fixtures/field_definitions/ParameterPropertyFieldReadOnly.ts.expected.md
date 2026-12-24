# field_definitions/ParameterPropertyFieldReadOnly.ts

## Input

```ts title="field_definitions/ParameterPropertyFieldReadOnly.ts"
/** @gqlType */
export default class SomeType {
  constructor(
    /** @gqlField */
    readonly hello: string,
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