# interfaces/ImplementsRenamedInterface.ts

## Input

```ts title="interfaces/ImplementsRenamedInterface.ts"
/** @gqlInterface Person */
interface DONT_USE_THIS {
  /** @gqlField */
  name: string;
}

/** @gqlType */
class User implements DONT_USE_THIS {
  __typename = "User" as const;
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
interface Person {
  name: String
}

type User implements Person {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Person {
  name: String
}

type User implements Person {
  name: String
}
`,
        fields: {}
    };
}
```