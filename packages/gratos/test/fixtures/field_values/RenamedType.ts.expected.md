# field_values/RenamedType.ts

## Input

```ts title="field_values/RenamedType.ts"
/** @gqlType User */
class UserResolver {
  /** @gqlField */
  name: string;
}

/** @gqlType */
class SomeType {
  /** @gqlField */
  me: UserResolver;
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