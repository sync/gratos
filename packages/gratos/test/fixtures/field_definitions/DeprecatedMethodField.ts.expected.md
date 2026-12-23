# field_definitions/DeprecatedMethodField.ts

## Input

```ts title="field_definitions/DeprecatedMethodField.ts"
/** @gqlType */
export default class SomeType {
  /**
   * @gqlField
   * @deprecated Use something else.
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
  hello: String @deprecated(reason: "Use something else.")
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String @deprecated(reason: "Use something else.")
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