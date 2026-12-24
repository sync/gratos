# field_values/ArrayOfPromises.ts

## Input

```ts title="field_values/ArrayOfPromises.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  b: Promise<string>[];
  /** @gqlField */
  c: Array<Promise<string>>;
}
```

## Output

### SDL

```graphql
type SomeType {
  b: [String!]
  c: [String!]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  b: [String!]
  c: [String!]
}
`,
        fields: {}
    };
}
```