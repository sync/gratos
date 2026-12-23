# top_level_fields/rootFields.ts

## Input

```ts title="top_level_fields/rootFields.ts"
import { Int } from "../../../Types";
/** @gqlQueryField */
export function greeting(): string {
  return "Hello world";
}

/** @gqlMutationField */
export function deleteSomething(): string {
  return "Hello world";
}

/** @gqlSubscriptionField */
export async function* range(from: Int): AsyncIterable<Int> {
  for (let i = from; i >= 0; i--) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    yield i;
  }
}
```

## Output

### SDL

```graphql
type Mutation {
  deleteSomething: String
}

type Query {
  greeting: String
}

type Subscription {
  range(from: Int!): Int
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { deleteSomething as mutationDeleteSomethingResolver, greeting as queryGreetingResolver, range as subscriptionRangeResolver } from "./rootFields";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Mutation {
  deleteSomething: String
}

type Query {
  greeting: String
}

type Subscription {
  range(from: Int!): Int
}
`,
        fields: {
            "Mutation.deleteSomething": {
                resolve() {
                    return mutationDeleteSomethingResolver();
                }
            },
            "Query.greeting": {
                resolve() {
                    return queryGreetingResolver();
                }
            },
            "Subscription.range": {
                subscribe(_source, args) {
                    return subscriptionRangeResolver(args.from);
                },
                resolve(payload) {
                    return payload;
                }
            }
        }
    };
}
```