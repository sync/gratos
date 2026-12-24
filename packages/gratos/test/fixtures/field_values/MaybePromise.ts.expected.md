# field_values/MaybePromise.ts

## Input

```ts title="field_values/MaybePromise.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  b: Promise<string> | null;
}
```

## Output

### SDL

```graphql
type SomeType {
  b: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  b: String
}
`,
        fields: {}
    };
}
```