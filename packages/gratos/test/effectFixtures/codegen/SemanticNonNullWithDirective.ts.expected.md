# codegen/SemanticNonNullWithDirective.ts

## Input

```ts title="codegen/SemanticNonNullWithDirective.ts"
// { "strictSemanticNullability": true }
import { Effect } from "effect";
import type { GqlInfo, Int } from "../../../Types";

/**
 * @gqlDirective on FIELD_DEFINITION
 */
export function cost(args: { weight: Int }) {}

/** @gqlType */
export class User {
  /**
   * The marker merges with the user directive into one `extensions` object.
   * @gqlField
   * @gqlAnnotate cost(weight: 2)
   */
  name(info: GqlInfo): Effect.Effect<string> {
    return Effect.succeed(info.fieldName);
  }

  /**
   * The directive alone, unchanged.
   * @gqlField
   * @gqlAnnotate cost(weight: 1)
   */
  plain(): string {
    return "plain";
  }
}

/** @gqlQueryField */
export function me(): User {
  return new User();
}
```

## Output

### SDL

```graphql
directive @cost(weight: Int!) on FIELD_DEFINITION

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
  """
  The marker merges with the user directive into one `extensions` object.
  """
  name: String @cost(weight: 2) @semanticNonNull
  """The directive alone, unchanged."""
  plain: String @cost(weight: 1) @semanticNonNull
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { me as queryMeResolver } from "./SemanticNonNullWithDirective";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `directive @cost(weight: Int!) on FIELD_DEFINITION

"""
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
  """
  The marker merges with the user directive into one \`extensions\` object.
  """
  name: String @cost(weight: 2) @semanticNonNull
  """The directive alone, unchanged."""
  plain: String @cost(weight: 1) @semanticNonNull
}
`,
        fields: {
            "Query.me": {
                resolve() {
                    return queryMeResolver();
                }
            },
            "User.name": {
                resolve(source, _args, _context, info) {
                    return source.name(info);
                }
            },
            "User.plain": {
                resolve(source) {
                    return source.plain();
                }
            }
        },
        directives: {
            "User.name": [{
                    name: "cost",
                    args: {
                        weight: 2
                    }
                }],
            "User.plain": [{
                    name: "cost",
                    args: {
                        weight: 1
                    }
                }]
        }
    };
}
```