# interfaces/ImplementsMultipleInterfaces.ts

## Input

```ts title="interfaces/ImplementsMultipleInterfaces.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): User {
    return new User();
  }
}

/** @gqlInterface */
interface Person {
  /** @gqlField */
  name: string;
}

/** @gqlInterface */
interface Actor {
  /** @gqlField */
  name: string;
}

/** @gqlType */
class User implements Person, Actor {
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

interface Person {
  name: String
}

type SomeType {
  me: User
}

type User implements Actor & Person {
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

interface Person {
  name: String
}

type SomeType {
  me: User
}

type User implements Actor & Person {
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