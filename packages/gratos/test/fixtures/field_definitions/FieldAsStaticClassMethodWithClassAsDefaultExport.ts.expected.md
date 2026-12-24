# field_definitions/FieldAsStaticClassMethodWithClassAsDefaultExport.ts

## Input

```ts title="field_definitions/FieldAsStaticClassMethodWithClassAsDefaultExport.ts"
/** @gqlType */
export default class User {
  /** @gqlField */
  name: string;

  /** @gqlField */
  static getUser(_: Query): User {
    return new User();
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
}

type User {
  name: String
}
```

### TypeScript

```ts
import queryGetUserResolver from "./FieldAsStaticClassMethodWithClassAsDefaultExport";
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  getUser: User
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
            }
        }
    };
}
```