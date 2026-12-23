# field_values/ArrayWithNullableItems.ts

## Input

```ts title="field_values/ArrayWithNullableItems.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): Array<string | null> {
    return ["Hello world!", null];
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: [String]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: [String]
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source) {
                    return source.hello();
                }
            }
        }
    };
}
```