# arguments/ArgumentWithDescription.ts

## Input

```ts title="arguments/ArgumentWithDescription.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(args: {
    /** The greeting to use. */
    greeting: string;
  }): string {
    return `${args.greeting} world!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello(
    """The greeting to use."""
    greeting: String!
  ): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello(
    """The greeting to use."""
    greeting: String!
  ): String
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source, args) {
                    return source.hello(args);
                }
            }
        }
    };
}
```