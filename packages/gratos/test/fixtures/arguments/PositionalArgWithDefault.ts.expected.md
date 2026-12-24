# arguments/PositionalArgWithDefault.ts

## Input

```ts title="arguments/PositionalArgWithDefault.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(greeting: string = "Hello"): string {
    return `${greeting} World`;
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
                    return source.hello(args.greeting);
                }
            }
        }
    };
}
```