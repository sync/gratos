# arguments/OptionalNonNullableArgumentWithDefault.ts

## Input

```ts title="arguments/OptionalNonNullableArgumentWithDefault.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello({ greeting = "Hello" }: { greeting?: string }): string {
    return `${greeting ?? "Hello"} World!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello(greeting: String! = "Hello"): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello(greeting: String! = "Hello"): String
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