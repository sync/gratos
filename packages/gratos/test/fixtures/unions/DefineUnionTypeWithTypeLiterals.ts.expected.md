# unions/DefineUnionTypeWithTypeLiterals.ts

## Input

```ts title="unions/DefineUnionTypeWithTypeLiterals.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me: Actor;
}

/** @gqlType */
type User = {
  __typename: "User";
  /** @gqlField */
  name: string;
};

/** @gqlType */
type Entity = {
  __typename: "Entity";
  /** @gqlField */
  description: string;
};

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