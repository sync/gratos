# field_values/PromiseOfPromise.ts

## Input

```ts title="field_values/PromiseOfPromise.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  b: Promise<Promise<string>>;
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