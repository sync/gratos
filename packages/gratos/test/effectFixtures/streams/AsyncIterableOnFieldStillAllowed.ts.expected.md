# streams/AsyncIterableOnFieldStillAllowed.ts

## Input

```ts title="streams/AsyncIterableOnFieldStillAllowed.ts"
// Plain AsyncIterable keeps upstream's behaviour outside Subscription: it is a list.

/** @gqlType */
export class User {
  /** @gqlField */
  async *greetings(): AsyncIterable<string> {
    yield "hi";
  }
}
```

## Output

### SDL

```graphql
type User {
  greetings: [String!]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type User {
  greetings: [String!]
}
`,
        fields: {
            "User.greetings": {
                resolve(source) {
                    return source.greetings();
                }
            }
        }
    };
}
```