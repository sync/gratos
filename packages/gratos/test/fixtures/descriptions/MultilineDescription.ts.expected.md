# descriptions/MultilineDescription.ts

## Input

```ts title="descriptions/MultilineDescription.ts"
/**
 * ’Twas brillig, and the slithy toves
 *   Did gyre and gimble in the wabe:
 * All mimsy were the borogoves,
 *   And the mome raths outgrabe.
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
"""
’Twas brillig, and the slithy toves
  Did gyre and gimble in the wabe:
All mimsy were the borogoves,
  And the mome raths outgrabe.
"""
type SomeType {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""
\u2019Twas brillig, and the slithy toves
  Did gyre and gimble in the wabe:
All mimsy were the borogoves,
  And the mome raths outgrabe.
"""
type SomeType {
  name: String
}
`,
        fields: {}
    };
}
```