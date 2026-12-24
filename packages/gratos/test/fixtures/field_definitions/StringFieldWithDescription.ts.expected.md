# field_definitions/StringFieldWithDescription.ts

## Input

```ts title="field_definitions/StringFieldWithDescription.ts"
/** @gqlType */
export default class SomeType {
  /**
   * Greet the world!
   * @gqlField
   */
  hello(): string {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  """Greet the world!"""
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  """Greet the world!"""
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