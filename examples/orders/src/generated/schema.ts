import type { GratosSchema } from "gratos";
import { cancelOrder as mutationCancelOrderResolver, order as queryOrderResolver, orders as queryOrdersResolver, orderChanged as subscriptionOrderChangedResolver } from "./../models/Order.ts";
import { user as queryUserResolver } from "./../models/User.ts";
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

type Mutation {
  """Cancels an open order."""
  cancelOrder(id: ID!): Order @semanticNonNull
}

"""An order a user placed."""
type Order {
  """Who placed it."""
  customer: User @semanticNonNull
  id: ID @semanticNonNull
  status: String @semanticNonNull
  total: Float @semanticNonNull
}

type Query {
  """One order, by id."""
  order(id: ID!): Order @semanticNonNull
  """A user's orders, newest first."""
  orders(first: Int, userId: ID!): [Order!] @semanticNonNull
  """A user, by id."""
  user(id: ID!): User @semanticNonNull
}

type Subscription {
  """One order as it is now, then each change to it."""
  orderChanged(id: ID!): Order @semanticNonNull
}

"""A user who places orders."""
type User {
  id: ID @semanticNonNull
  name: String @semanticNonNull
}
`,
        fields: {
            "Mutation.cancelOrder": {
                resolve(_source, args, context) {
                    return mutationCancelOrderResolver(context, args.id);
                }
            },
            "Order.customer": {
                resolve(source, _args, context) {
                    return source.customer(context);
                }
            },
            "Query.order": {
                resolve(_source, args, context) {
                    return queryOrderResolver(context, args.id);
                }
            },
            "Query.orders": {
                resolve(_source, args, context) {
                    return queryOrdersResolver(context, args.userId, args.first);
                }
            },
            "Query.user": {
                resolve(_source, args, context) {
                    return queryUserResolver(context, args.id);
                }
            },
            "Subscription.orderChanged": {
                subscribe(_source, args, context) {
                    return subscriptionOrderChangedResolver(context, args.id);
                },
                resolve(payload) {
                    return payload;
                }
            }
        }
    };
}
