# field_definitions/LiteralBooleanField.ts

## Input

```ts title="field_definitions/LiteralBooleanField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): true {
    return true;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: Boolean
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: Boolean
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