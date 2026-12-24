# directives/directiveOnInputObjectType.ts

## Input

```ts title="directives/directiveOnInputObjectType.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on INPUT_OBJECT
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlInput
 * @gqlAnnotate max(foo: 10)
 */
type MyType = {
  myField: string;
};
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on INPUT_OBJECT

input MyType @max(foo: 10) {
  myField: String!
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on INPUT_OBJECT

input MyType @max(foo: 10) {
  myField: String!
}
`,
        fields: {},
        directives: {
            MyType: [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```