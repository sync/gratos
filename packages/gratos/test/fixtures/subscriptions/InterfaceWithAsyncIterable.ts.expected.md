# subscriptions/InterfaceWithAsyncIterable.ts

## Input

```ts title="subscriptions/InterfaceWithAsyncIterable.ts"
/** @gqlInterface */
export interface NotSubscription {
  /** @gqlField */
  greetings(): AsyncIterable<string>;
}
```

## Output

### SDL

```graphql
interface NotSubscription {
  greetings: [String!]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface NotSubscription {
  greetings: [String!]
}
`,
        fields: {}
    };
}
```