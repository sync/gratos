# directives/directiveOnInterface.ts

## Input

```ts title="directives/directiveOnInterface.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on INTERFACE
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlInterface
 * @gqlAnnotate max(foo: 10)
 */
interface MyInterface {
  /** @gqlField */
  myField: string;
}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on INTERFACE

interface MyInterface @max(foo: 10) {
  myField: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on INTERFACE

interface MyInterface @max(foo: 10) {
  myField: String
}
`,
        fields: {},
        directives: {
            MyInterface: [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```