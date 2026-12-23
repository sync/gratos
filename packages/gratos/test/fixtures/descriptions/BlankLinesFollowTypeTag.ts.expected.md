# descriptions/BlankLinesFollowTypeTag.ts

## Input

```ts title="descriptions/BlankLinesFollowTypeTag.ts"
/**
 * @gqlType
 *
 *
 *
 *
 *
 */
class SomeType {
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
type SomeType {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  name: String
}
`,
        fields: {}
    };
}
```