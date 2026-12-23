# typename/PropertyTypename.ts

## Input

```ts title="typename/PropertyTypename.ts"
/** @gqlType */
export class User {
  __typename = "User" as const;
  /** @gqlField */
  name: string = "Alice";
}
```

## Output

### SDL

```graphql
type User {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type User {
  name: String
}
`,
        fields: {}
    };
}
```