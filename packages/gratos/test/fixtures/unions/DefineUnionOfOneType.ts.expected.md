# unions/DefineUnionOfOneType.ts

## Input

```ts title="unions/DefineUnionOfOneType.ts"
/** @gqlType */
class User {
  __typename = "User" as const;
  /** @gqlField */
  name: string;
}

/** @gqlUnion */
type Actor = User;
```

## Output

### SDL

```graphql
union Actor = User

type User {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `union Actor = User

type User {
  name: String
}
`,
        fields: {}
    };
}
```