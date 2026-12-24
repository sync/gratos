# codegen/OptionalMethodResolvers.ts

## Input

```ts title="codegen/OptionalMethodResolvers.ts"
/** @gqlType */
export interface User {
  /**
   * An optional method: a source may omit it, so its resolve calls it with `?.`. As with
   * graphql-js' default resolver, an omitted method resolves to `null` without an error.
   */
  /** @gqlField */
  nickname?(): string | null;

  /** An optional method with arguments. */
  /** @gqlField */
  greeting?(args: { name: string }): string | null;

  /** A required method keeps a plain call. */
  /** @gqlField */
  id(): string;
}

/** @gqlQueryField */
export function me(): User {
  return { id: () => "1" };
}
```

## Output

### SDL

```graphql
type Query {
  me: User
}

type User {
  greeting(name: String!): String
  id: String
  nickname: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as queryMeResolver } from "./OptionalMethodResolvers";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  me: User
}

type User {
  greeting(name: String!): String
  id: String
  nickname: String
}
`,
        fields: {
            "Query.me": {
                resolve() {
                    return queryMeResolver();
                }
            },
            "User.greeting": {
                resolve(source, args) {
                    return source.greeting?.(args);
                }
            },
            "User.id": {
                resolve(source) {
                    return source.id();
                }
            },
            "User.nickname": {
                resolve(source) {
                    return source.nickname?.();
                }
            }
        }
    };
}
```