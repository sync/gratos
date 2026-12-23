# interfaces/IgnoresExtendsClause.ts

## Input

```ts title="interfaces/IgnoresExtendsClause.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): User {
    return new User();
  }
}

class Person {
  name: string;
}

/** @gqlInterface */
interface Actor {
  /** @gqlField */
  name: string;
}

/** @gqlType */
class User extends Person implements Actor {
  __typename = "User" as const;
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
interface Actor {
  name: String
}

type SomeType {
  me: User
}

type User implements Actor {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Actor {
  name: String
}

type SomeType {
  me: User
}

type User implements Actor {
  name: String
}
`,
        fields: {
            "SomeType.me": {
                resolve(source) {
                    return source.me();
                }
            }
        }
    };
}
```