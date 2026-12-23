# field_values/RenamedTypeOutOfOrder.ts

## Input

```ts title="field_values/RenamedTypeOutOfOrder.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  me: UserResolver;
}

/** @gqlType User */
class UserResolver {
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
type SomeType {
  me: User
}

type User {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  me: User
}

type User {
  name: String
}
`,
        fields: {}
    };
}
```