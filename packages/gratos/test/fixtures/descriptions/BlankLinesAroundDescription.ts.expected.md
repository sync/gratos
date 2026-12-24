# descriptions/BlankLinesAroundDescription.ts

## Input

```ts title="descriptions/BlankLinesAroundDescription.ts"
/**
 *
 *
 *
 *
 *
 *
 *
 *
 *
 * Sup
 *
 *
 *
 *
 *
 *
 *
 *
 * @gqlType
 */
class SomeType {
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
"""Sup"""
type SomeType {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""Sup"""
type SomeType {
  name: String
}
`,
        fields: {}
    };
}
```