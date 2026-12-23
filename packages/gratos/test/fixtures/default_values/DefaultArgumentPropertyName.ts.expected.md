# default_values/DefaultArgumentPropertyName.ts

## Input

```ts title="default_values/DefaultArgumentPropertyName.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello({ if: x = false }: { if: boolean }): string {
    return x ? "hello" : "world";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello(if: Boolean! = false): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello(if: Boolean! = false): String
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