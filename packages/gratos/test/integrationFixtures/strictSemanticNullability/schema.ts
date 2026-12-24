import type { GratosSchema } from "grats";
import { actuallyReturnsAsyncNull as queryActuallyReturnsAsyncNullResolver, actuallyReturnsNull as queryActuallyReturnsNullResolver, me as queryMeResolver, names as subscriptionNamesResolver } from "./index.js";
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

interface IPerson {
  name: String @semanticNonNull
}

type Query {
  actuallyReturnsAsyncNull: String @semanticNonNull
  actuallyReturnsNull: String @semanticNonNull
  me: User @semanticNonNull
}

type Subscription {
  names: String @semanticNonNull
}

type User implements IPerson {
  name: String @semanticNonNull
  notName: String @semanticNonNull
}
`,
        fields: {
            "Query.actuallyReturnsAsyncNull": {
                resolve() {
                    return queryActuallyReturnsAsyncNullResolver();
                }
            },
            "Query.actuallyReturnsNull": {
                resolve() {
                    return queryActuallyReturnsNullResolver();
                }
            },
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
            "User.notName": {
                resolve(source) {
                    return source.alsoName;
                }
            }
        }
    };
}
