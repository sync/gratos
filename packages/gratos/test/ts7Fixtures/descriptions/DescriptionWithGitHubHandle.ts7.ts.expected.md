# descriptions/DescriptionWithGitHubHandle.ts7.ts

## Input

```ts title="descriptions/DescriptionWithGitHubHandle.ts7.ts"
/**
 * This type was added by @captbaritone!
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
"""This type was added by"""
type SomeType {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This type was added by"""
type SomeType {
  name: String
}
`,
        fields: {}
    };
}
```