# unions/UnionWithDescription.ts

## Input

```ts title="unions/UnionWithDescription.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me: Actor;
}

/** @gqlType */
class User {
  __typename = "User" as const;
  /** @gqlField */
  name: string;
}

/** @gqlType */
class Entity {
  __typename = "Entity" as const;
  /** @gqlField */
  description: string;
}

/**
 * One type to rule them all, and in a union bind them.
 * @gqlUnion
 */
type Actor = User | Entity;
```

## Output

### SDL

```graphql
"""One type to rule them all, and in a union bind them."""
union Actor = Entity | User

type Entity {
  description: String
}

type SomeType {
  me: Actor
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
        typeDefs: `"""One type to rule them all, and in a union bind them."""
union Actor = Entity | User

type Entity {
  description: String
}

type SomeType {
  me: Actor
}

type User {
  name: String
}
`,
        fields: {}
    };
}
```