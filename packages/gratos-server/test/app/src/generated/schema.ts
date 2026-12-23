import type { GratosSchema } from "gratos";
import { setStatus as mutationSetStatusResolver, greeting as queryGreetingResolver, missingLabel as queryMissingLabelResolver, order as queryOrderResolver, greetings as subscriptionGreetingsResolver, heldWatch as subscriptionHeldWatchResolver, labels as subscriptionLabelsResolver, orderChanged as subscriptionOrderChangedResolver, watch as subscriptionWatchResolver } from "./../models/Order.ts";
import { viewerOf } from "./../context.ts";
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
  setStatus(id: String!, status: String!): Order @semanticNonNull
}

type Order {
  confirmation: String @semanticNonNull
  heldNote: String @semanticNonNull
  id: String @semanticNonNull
  label: String @semanticNonNull
  slowNote: String @semanticNonNull
  status: String @semanticNonNull
}

type Query {
  greeting: String @semanticNonNull
  missingLabel: String @semanticNonNull
  order(id: String!): Order @semanticNonNull
}

type Subscription {
  greetings: String @semanticNonNull
  heldWatch: String @semanticNonNull
  labels: String @semanticNonNull
  orderChanged(id: String!): Order @semanticNonNull
  watch: String @semanticNonNull
}
`,
        fields: {
            "Mutation.setStatus": {
                resolve(_source, args, context) {
                    return mutationSetStatusResolver(args.id, args.status, context);
                }
            },
            "Order.confirmation": {
                resolve(source, _args, context) {
                    return source.confirmation(context);
                }
            },
            "Order.heldNote": {
                resolve(source) {
                    return source.heldNote();
                }
            },
            "Order.label": {
                resolve(source) {
                    return source.label();
                }
            },
            "Order.slowNote": {
                resolve(source) {
                    return source.slowNote();
                }
            },
            "Query.greeting": {
                async resolve(_source, _args, context) {
                    return queryGreetingResolver(await viewerOf(context));
                }
            },
            "Query.missingLabel": {
                resolve() {
                    return queryMissingLabelResolver();
                }
            },
            "Query.order": {
                resolve(_source, args, context) {
                    return queryOrderResolver(args.id, context);
                }
            },
            "Subscription.greetings": {
                async subscribe(_source, _args, context) {
                    return subscriptionGreetingsResolver(await viewerOf(context));
                },
                resolve(payload) {
                    return payload;
                }
            },
            "Subscription.heldWatch": {
                subscribe(_source, _args, context) {
                    return subscriptionHeldWatchResolver(context);
                },
                resolve(payload) {
                    return payload;
                }
            },
            "Subscription.labels": {
                subscribe() {
                    return subscriptionLabelsResolver();
                },
                resolve(payload) {
                    return payload;
                }
            },
            "Subscription.orderChanged": {
                subscribe(_source, args, context) {
                    return subscriptionOrderChangedResolver(args.id, context);
                },
                resolve(payload) {
                    return payload;
                }
            },
            "Subscription.watch": {
                async subscribe(_source, _args, context) {
                    return subscriptionWatchResolver(await viewerOf(context), context);
                },
                resolve(payload) {
                    return payload;
                }
            }
        }
    };
}
