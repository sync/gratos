# resolverMap/PlainFieldsResolverMap.ts

## Input

```ts title="resolverMap/PlainFieldsResolverMap.ts"
// { "EXPERIMENTAL__emitResolverMap": true }

/** Without Effect or Stream, the resolver map compiles as upstream's does. */
/** @gqlQueryField */
export async function greeting(): Promise<string> {
  return "hello";
}

/** @gqlSubscriptionField */
export async function* ticks(): AsyncIterable<string> {
  yield "tick";
}
```

## Output

### SDL

```graphql
type Query {
  greeting: String
}

type Subscription {
  ticks: String
}
```

### TypeScript

```ts
import type { IResolvers } from "@graphql-tools/utils";
import { greeting as queryGreetingResolver, ticks as subscriptionTicksResolver } from "./PlainFieldsResolverMap";
export function getResolverMap(): IResolvers {
    return {
        Query: {
            greeting() {
                return queryGreetingResolver();
            }
        },
        Subscription: {
            ticks() {
                return subscriptionTicksResolver();
            }
        }
    };
}
```