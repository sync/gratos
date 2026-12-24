# directives/directiveOnObjectType.ts

## Input

```ts title="directives/directiveOnObjectType.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on OBJECT
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlType
 * @gqlAnnotate max(foo: 10)
 */
type MyType = {
  /** @gqlField */
  myField: string;
};
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on OBJECT

type MyType @max(foo: 10) {
  myField: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on OBJECT

type MyType @max(foo: 10) {
  myField: String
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