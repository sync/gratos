# subscriptions/NonSubscriptionClassWithAsyncIterable.ts

## Input

```ts title="subscriptions/NonSubscriptionClassWithAsyncIterable.ts"
// { "nullableByDefault": false }
/** @gqlType */
export class User {
  /** @gqlField */
  async *greetings(): AsyncIterable<string> {
    yield "Hello";
    yield "World";
  }

  /** @gqlField */
  async *maybeGreetings(): AsyncIterable<string> | null {
    null;
  }
  /** @gqlField */
  async *greetingsMaybe(): AsyncIterable<string | null> {
    null;
  }

  /** @gqlField */
  async *maybeGreetingsMaybe(): AsyncIterable<string | null> | null {
    null;
  }
}
```

## Output

### SDL

```graphql
type User {
  greetings: [String!]!
  greetingsMaybe: [String]!
  maybeGreetings: [String!]
  maybeGreetingsMaybe: [String]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type User {
  greetings: [String!]!
  greetingsMaybe: [String]!
  maybeGreetings: [String!]
  maybeGreetingsMaybe: [String]
}
`,
        fields: {
            "User.greetings": {
                resolve(source) {
                    return source.greetings();
                }
            },
            "User.greetingsMaybe": {
                resolve(source) {
                    return source.greetingsMaybe();
                }
            },
            "User.maybeGreetings": {
                resolve(source) {
                    return source.maybeGreetings();
                }
            },
            "User.maybeGreetingsMaybe": {
                resolve(source) {
                    return source.maybeGreetingsMaybe();
                }
            }
        }
    };
}
```