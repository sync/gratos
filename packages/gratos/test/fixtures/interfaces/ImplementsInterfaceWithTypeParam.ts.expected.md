# interfaces/ImplementsInterfaceWithTypeParam.ts

## Input

```ts title="interfaces/ImplementsInterfaceWithTypeParam.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): User {
    return new User();
  }
}

/** @gqlInterface */
interface Person<T> {
  /** @gqlField */
  name: string;

  other: T;
}

/** @gqlType */
class User implements Person<string> {
  __typename = "User" as const;
  /** @gqlField */
  name: string;

  other: string;
}
```

## Output

### SDL

```graphql
interface Person {
  name: String
}

type SomeType {
  me: User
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

type SomeType {
  me: User
}

type User implements Person {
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