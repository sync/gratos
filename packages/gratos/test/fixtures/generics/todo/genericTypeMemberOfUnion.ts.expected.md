# generics/todo/genericTypeMemberOfUnion.ts

## Input

```ts title="generics/todo/genericTypeMemberOfUnion.ts"
/** @gqlType */
export class User<T> {
  __typename: "User";
  /** @gqlField */
  name: string;

  /** @gqlField */
  friend: T;
}

/** @gqUnion */
type Friendly = User<Dog>;

/** @gqlType */
class Dog {
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
type Dog {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Dog {
  name: String
}
`,
        fields: {}
    };
}
```