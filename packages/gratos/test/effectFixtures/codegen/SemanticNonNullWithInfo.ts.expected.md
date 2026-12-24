# codegen/SemanticNonNullWithInfo.ts

## Input

```ts title="codegen/SemanticNonNullWithInfo.ts"
// { "strictSemanticNullability": true }
import { Effect } from "effect";
import type { GqlInfo } from "../../../Types";

/** @gqlType */
export class User {
  /** The marker, on a method that takes `GqlInfo`. */
  /** @gqlField */
  name(info: GqlInfo): Effect.Effect<string> {
    return Effect.succeed(info.fieldName);
  }

  /** `GqlInfo` alone: no marker. */
  /** @gqlField */
  path(info: GqlInfo): string {
    return info.fieldName;
  }

  /** The marker, on a method with no parameter. */
  /** @gqlField */
  greeting(): Effect.Effect<string> {
    return Effect.succeed("hi");
  }
}

/** @gqlQueryField */
export function me(info: GqlInfo): User {
  return new User();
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

type User {
  greeting: String @semanticNonNull
  name: String @semanticNonNull
  path: String @semanticNonNull
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as queryMeResolver } from "./SemanticNonNullWithInfo";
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

type User {
  greeting: String @semanticNonNull
  name: String @semanticNonNull
  path: String @semanticNonNull
}
`,
        fields: {
            "Query.me": {
                resolve(_source, _args, _context, info) {
                    return queryMeResolver(info);
                }
            },
            "User.greeting": {
                resolve(source) {
                    return source.greeting();
                }
            },
            "User.name": {
                resolve(source, _args, _context, info) {
                    return source.name(info);
                }
            },
            "User.path": {
                resolve(source, _args, _context, info) {
                    return source.path(info);
                }
            }
        }
    };
}
```