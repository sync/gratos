# examples/readme.ts

## Input

```ts title="examples/readme.ts"
/** @gqlType */
type Query = unknown;

/** @gqlField */
export function me(_: Query): UserResolver {
  return new UserResolver();
}
/**
 * @gqlField
 * @deprecated Please use `me` instead.
 */
export function viewer(_: Query): UserResolver {
  return new UserResolver();
}

/**
 * A user in our kick-ass system!
 * @gqlType User
 */
class UserResolver {
  /** @gqlField */
  name: string = "Alice";

  /** @gqlField */
  greeting(args: { salutation: string }): string {
    return `${args.salutation}, ${this.name}`;
  }
}
```

## Output

### SDL

```graphql
type Query {
  me: User
  viewer: User @deprecated(reason: "Please use `me` instead.")
}

"""A user in our kick-ass system!"""
type User {
  greeting(salutation: String!): String
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as queryMeResolver, viewer as queryViewerResolver } from "./readme";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  me: User
  viewer: User @deprecated(reason: "Please use \`me\` instead.")
}

"""A user in our kick-ass system!"""
type User {
  greeting(salutation: String!): String
  name: String
}
`,
        fields: {
            "Query.me": {
                resolve(source) {
                    return queryMeResolver(source);
                }
            },
            "Query.viewer": {
                resolve(source) {
                    return queryViewerResolver(source);
                }
            },
            "User.greeting": {
                resolve(source, args) {
                    return source.greeting(args);
                }
            }
        }
    };
}
```