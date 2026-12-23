# field_definitions/LiteralStringField.ts

## Input

```ts title="field_definitions/LiteralStringField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): "hello" {
    return "hello";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String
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