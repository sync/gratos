# todo/userExample.ts

## Input

```ts title="todo/userExample.ts"
/** @gqlType */
type SomeType = {};

/** @gqlField */
export function me(_: SomeType): User {
  return { firstName: "John", lastName: "Doe" };
}

/** @gqlType */
type User = {
  /** @gqlField */
  firstName: string;
  /** @gqlField */
  lastName: string;
};

/** @gqlField */
export function fullName(user: User): string {
  return `${user.firstName} ${user.lastName}`;
}
```

## Output

### SDL

```graphql
type SomeType {
  me: User
}

type User {
  firstName: String
  fullName: String
  lastName: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as someTypeMeResolver, fullName as userFullNameResolver } from "./userExample";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  me: User
}

type User {
  firstName: String
  fullName: String
  lastName: String
}
`,
        fields: {
            "SomeType.me": {
                resolve(source) {
                    return someTypeMeResolver(source);
                }
            },
            "User.fullName": {
                resolve(source) {
                    return userFullNameResolver(source);
                }
            }
        }
    };
}
```