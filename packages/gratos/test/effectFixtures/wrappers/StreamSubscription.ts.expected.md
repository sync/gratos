# wrappers/StreamSubscription.ts

## Input

```ts title="wrappers/StreamSubscription.ts"
import { Stream } from "effect";
import type { Int } from "../../../Types";

/** @gqlSubscriptionField */
export function countdown(from: Int): Stream.Stream<Int> {
  return Stream.make(from, from - 1, 0);
}

/** @gqlSubscriptionField */
export function maybeTicks(): Stream.Stream<string | null, Error> {
  return Stream.make("tick", null);
}
```

## Output

### SDL

```graphql
type Subscription {
  countdown(from: Int!): Int
  maybeTicks: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { countdown as subscriptionCountdownResolver, maybeTicks as subscriptionMaybeTicksResolver } from "./StreamSubscription";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Subscription {
  countdown(from: Int!): Int
  maybeTicks: String
}
`,
        fields: {
            "Subscription.countdown": {
                subscribe(_source, args) {
                    return subscriptionCountdownResolver(args.from);
                },
                resolve(payload) {
                    return payload;
                }
            },
            "Subscription.maybeTicks": {
                subscribe() {
                    return subscriptionMaybeTicksResolver();
                },
                resolve(payload) {
                    return payload;
                }
            }
        }
    };
}
```