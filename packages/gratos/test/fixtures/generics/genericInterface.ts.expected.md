# generics/genericInterface.ts

## Input

```ts title="generics/genericInterface.ts"
/** @gqlType */
class User implements Friendly<Dog> {
  __typename: "User";
  /** @gqlField */
  name: string;
  /** @gqlField */
  to: Dog;
}

/** @gqlInterface */
interface Friendly<T> {
  /** @gqlField */
  to: T;
}

/** @gqlType */
class Dog {
  /** @gqlField */
  name: string;
  /** @gqlField */
  bestFriend: Friendly<Dog>;
}
```

## Output

### SDL

```graphql
interface DogFriendly {
  to: Dog
}

type Dog {
  bestFriend: DogFriendly
  name: String
}

type User implements DogFriendly {
  name: String
  to: Dog
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface DogFriendly {
  to: Dog
}

type Dog {
  bestFriend: DogFriendly
  name: String
}

type User implements DogFriendly {
  name: String
  to: Dog
}
`,
        fields: {}
    };
}
```