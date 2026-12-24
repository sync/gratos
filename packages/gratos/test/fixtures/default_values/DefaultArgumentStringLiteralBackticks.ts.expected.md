# default_values/DefaultArgumentStringLiteralBackticks.ts

## Input

```ts title="default_values/DefaultArgumentStringLiteralBackticks.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello({ greeting = `hello` }: { greeting: string }): string {
    return `${greeting} world!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello(greeting: String! = "hello"): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello(greeting: String! = "hello"): String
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