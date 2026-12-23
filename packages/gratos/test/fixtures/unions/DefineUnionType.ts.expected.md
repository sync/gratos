# unions/DefineUnionType.ts

## Input

```ts title="unions/DefineUnionType.ts"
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

/** @gqlUnion */
type Actor = User | Entity;
```

## Output

### SDL

```graphql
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
        typeDefs: `union Actor = Entity | User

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