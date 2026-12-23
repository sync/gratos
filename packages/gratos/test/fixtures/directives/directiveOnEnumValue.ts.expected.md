# directives/directiveOnEnumValue.ts

## Input

```ts title="directives/directiveOnEnumValue.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on ENUM_VALUE
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlEnum
 */
enum MyEnum {
  /** @gqlAnnotate max(foo: 10) */
  a = "A",
  b = "B",
}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on ENUM_VALUE

enum MyEnum {
  A @max(foo: 10)
  B
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on ENUM_VALUE

enum MyEnum {
  A @max(foo: 10)
  B
}
`,
        fields: {},
        directives: {
            "MyEnum.A": [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```