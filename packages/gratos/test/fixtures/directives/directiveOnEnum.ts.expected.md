# directives/directiveOnEnum.ts

## Input

```ts title="directives/directiveOnEnum.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on ENUM
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlEnum
 * @gqlAnnotate max(foo: 10)
 */
type MyEnum = "A" | "B";
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on ENUM

enum MyEnum @max(foo: 10) {
  A
  B
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on ENUM

enum MyEnum @max(foo: 10) {
  A
  B
}
`,
        fields: {},
        directives: {
            MyEnum: [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```