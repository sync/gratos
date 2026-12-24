# codegen/EffectPropertyResolvers.ts

## Input

```ts title="codegen/EffectPropertyResolvers.ts"
// { "strictSemanticNullability": true }
import { Effect } from "effect";

/**
 * Same-name Effect-backed properties and getters get an explicit resolve, so the Effect layer
 * can run the Effect (and check its value when the field is semantically non-null).
 */
/** @gqlType */
export class User {
  /** @gqlField */
  name: Effect.Effect<string> = Effect.succeed("Ada");

  /** @gqlField */
  get email(): Effect.Effect<string> {
    return Effect.succeed("ada@example.com");
  }

  /** Nullable: no marker, but still an explicit resolve. */
  /** @gqlField */
  nickname: Effect.Effect<string | null> = Effect.succeed(null);

  /** A plain property keeps graphql-js' default resolver. */
  /** @gqlField */
  id: string = "u-1";
}

/** @gqlType */
export type Post = {
  /** @gqlField */
  title: Effect.Effect<string>;
};

/** @gqlQueryField */
export function me(): User {
  return new User();
}

/** @gqlQueryField */
export function post(): Post {
  return { title: Effect.succeed("Hello") };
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

type Post {
  title: String @semanticNonNull
}

type Query {
  me: User @semanticNonNull
  post: Post @semanticNonNull
}

type User {
  email: String @semanticNonNull
  id: String @semanticNonNull
  name: String @semanticNonNull
  nickname: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as queryMeResolver, post as queryPostResolver } from "./EffectPropertyResolvers";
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

type Post {
  title: String @semanticNonNull
}

type Query {
  me: User @semanticNonNull
  post: Post @semanticNonNull
}

type User {
  email: String @semanticNonNull
  id: String @semanticNonNull
  name: String @semanticNonNull
  nickname: String
}
`,
        fields: {
            "Post.title": {
                resolve(source) {
                    return source.title;
                }
            },
            "Query.me": {
                resolve() {
                    return queryMeResolver();
                }
            },
            "Query.post": {
                resolve() {
                    return queryPostResolver();
                }
            },
            "User.email": {
                resolve(source) {
                    return source.email;
                }
            },
            "User.name": {
                resolve(source) {
                    return source.name;
                }
            },
            "User.nickname": {
                resolve(source) {
                    return source.nickname;
                }
            }
        }
    };
}
```