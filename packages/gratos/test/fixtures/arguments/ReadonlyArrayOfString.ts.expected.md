# arguments/ReadonlyArrayOfString.ts

## Input

```ts title="arguments/ReadonlyArrayOfString.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(greetings: readonly string[]): string {
    return `${greetings.join(", ")} world!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello(greetings: [String!]!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello(greetings: [String!]!): String
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source, args) {
                    return source.hello(args.greetings);
                }
            }
        }
    };
}
```