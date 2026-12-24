# codegen/EffectSemanticNonNull.ts

## Input

```ts title="codegen/EffectSemanticNonNull.ts"
// { "strictSemanticNullability": true }
import { Effect, Stream } from "effect";

/** @gqlType */
export class User {
  /** An Effect: the server checks the value it succeeds with. */
  /** @gqlField */
  name(): Effect.Effect<string> {
    return Effect.succeed("Ada");
  }

  /** A plain value: the server checks it too. */
  /** @gqlField */
  async email(): Promise<string> {
    return "ada@example.com";
  }
}

/** @gqlQueryField */
export function me(): Effect.Effect<User> {
  return Effect.succeed(new User());
}

/** The server checks each event. */
/** @gqlSubscriptionField */
export function names(): Stream.Stream<string> {
  return Stream.make("Ada");
}
```

## Output

### SDL

```graphql
"""
Indicates that a position is semantically non null: it is only null if there is a matching error in the `errors` array.
In all other cases, the position is non-null.

Tools doing code generation may use this information to generate the position as non-null if field errors are handled out of band:

```graphql
type User {
    # email is semantically non-null and can be generated as non-null by error-handling clients.
    email: String @semanticNonNull
}
```

The `levels` argument indicates what levels are semantically non null in case of lists:

```graphql
type User {
    # friends is semantically non null
    friends: [User] @semanticNonNull # same as @semanticNonNull(levels: [0])

    # every friends[k] is semantically non null
    friends: [User] @semanticNonNull(levels: [1])

    # friends as well as every friends[k] is semantically non null
    friends: [User] @semanticNonNull(levels: [0, 1])
}
```

`levels` are zero indexed.
Passing a negative level or a level greater than the list dimension is an error.
"""
directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION

type Query {
  me: User @semanticNonNull
}

type Subscription {
  names: String @semanticNonNull
}

type User {
  email: String @semanticNonNull
  name: String @semanticNonNull
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as queryMeResolver, names as subscriptionNamesResolver } from "./EffectSemanticNonNull";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""
Indicates that a position is semantically non null: it is only null if there is a matching error in the \`errors\` array.
In all other cases, the position is non-null.

Tools doing code generation may use this information to generate the position as non-null if field errors are handled out of band:

\`\`\`graphql
type User {
    # email is semantically non-null and can be generated as non-null by error-handling clients.
    email: String @semanticNonNull
}
\`\`\`

The \`levels\` argument indicates what levels are semantically non null in case of lists:

\`\`\`graphql
type User {
    # friends is semantically non null
    friends: [User] @semanticNonNull # same as @semanticNonNull(levels: [0])

    # every friends[k] is semantically non null
    friends: [User] @semanticNonNull(levels: [1])

    # friends as well as every friends[k] is semantically non null
    friends: [User] @semanticNonNull(levels: [0, 1])
}
\`\`\`

\`levels\` are zero indexed.
Passing a negative level or a level greater than the list dimension is an error.
"""
directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION

type Query {
  me: User @semanticNonNull
}

type Subscription {
  names: String @semanticNonNull
}

type User {
  email: String @semanticNonNull
  name: String @semanticNonNull
}
`,
        fields: {
            "Query.me": {
                resolve() {
                    return queryMeResolver();
                }
            },
            "Subscription.names": {
                subscribe() {
                    return subscriptionNamesResolver();
                },
                resolve(payload) {
                    return payload;
                }
            },
            "User.email": {
                resolve(source) {
                    return source.email();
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