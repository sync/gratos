# type_definitions/ClassImplementsNonGqlInterface.ts

## Input

```ts title="type_definitions/ClassImplementsNonGqlInterface.ts"
/**
 * The root of all evil.
 * @gqlType
 */
export default class User implements IPerson {
  /** @gqlField */
  hello: string;
}

interface IPerson {
  hello: string;
}
```

## Output

### SDL

```graphql
"""The root of all evil."""
type User {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""The root of all evil."""
type User {
  hello: String
}
`,
        fields: {}
    };
}
```