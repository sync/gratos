# examples/playground.ts

## Input

```ts title="examples/playground.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): UserResolver {
    return new UserResolver();
  }
  /**
   * @gqlField
   * @deprecated Please use `me` instead.
   */
  viewer(): UserResolver {
    return new UserResolver();
  }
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

/** @gqlField */
export function getUser(_: SomeType): UserResolver {
  return new UserResolver();
}
```

## Output

### SDL

```graphql
type SomeType {
  getUser: User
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
import { getUser as someTypeGetUserResolver } from "./playground";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  getUser: User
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
            "SomeType.getUser": {
                resolve(source) {
                    return someTypeGetUserResolver(source);
                }
            },
            "SomeType.me": {
                resolve(source) {
                    return source.me();
                }
            },
            "SomeType.viewer": {
                resolve(source) {
                    return source.viewer();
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