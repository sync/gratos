# field_values/LinkedFieldWithTypeArg.ts

## Input

```ts title="field_values/LinkedFieldWithTypeArg.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  async me(): Promise<User<string>> {
    return new User();
  }
}

/** @gqlType */
class User<T> {
  /** @gqlField */
  name(): string {
    return "Alice";
  }
  /** @gqlField */
  friends(): User[] {
    return [new User()];
  }

  other: T;
}
```

## Output

### SDL

```graphql
type SomeType {
  me: User
}

type User {
  friends: [User!]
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
  friends: [User!]
  name: String
}
`,
        fields: {
            "SomeType.me": {
                resolve(source) {
                    return source.me();
                }
            },
            "User.friends": {
                resolve(source) {
                    return source.friends();
                }
            },
            "User.name": {
                resolve(source) {
                    return source.name();
                }
            }
        }
    };
}
```