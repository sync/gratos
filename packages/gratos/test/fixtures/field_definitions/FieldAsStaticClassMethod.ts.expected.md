# field_definitions/FieldAsStaticClassMethod.ts

## Input

```ts title="field_definitions/FieldAsStaticClassMethod.ts"
/** @gqlType */
export class User {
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
import type { GratosSchema } from "grats";
import { User as queryGetUserResolver } from "./FieldAsStaticClassMethod";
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