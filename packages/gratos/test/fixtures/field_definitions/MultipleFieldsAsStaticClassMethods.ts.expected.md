# field_definitions/MultipleFieldsAsStaticClassMethods.ts

## Input

```ts title="field_definitions/MultipleFieldsAsStaticClassMethods.ts"
/** @gqlType */
export class User {
  /** @gqlField */
  name: string;

  /** @gqlField */
  static getUser(_: Query): User {
    return new User();
  }

  /** @gqlField */
  static getUsers(_: Query): User[] {
    return [new User()];
  }
}

/** @gqlType */
type Query = unknown;
```

## Output

### SDL

```graphql
type Query {
  getUser: User
  getUsers: [User!]
}

type User {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { User as queryGetUserResolver, User as queryGetUsersResolver } from "./MultipleFieldsAsStaticClassMethods";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  getUser: User
  getUsers: [User!]
}

type User {
  name: String
}
`,
        fields: {
            "Query.getUser": {
                resolve(source) {
                    return queryGetUserResolver.getUser(source);
                }
            },
            "Query.getUsers": {
                resolve(source) {
                    return queryGetUsersResolver.getUsers(source);
                }
            }
        }
    };
}
```