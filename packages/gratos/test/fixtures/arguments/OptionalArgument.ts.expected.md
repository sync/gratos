# arguments/OptionalArgument.ts

## Input

```ts title="arguments/OptionalArgument.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello({ greeting }: { greeting?: string | null }): string {
    return `${greeting ?? "Hello"} World!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello(greeting: String): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello(greeting: String): String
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