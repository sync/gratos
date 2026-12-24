# directives/directiveOnInputFieldDefinition.ts

## Input

```ts title="directives/directiveOnInputFieldDefinition.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on INPUT_FIELD_DEFINITION
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlInput
 */
type MyType = {
  /** @gqlAnnotate max(foo: 10) */
  myField: string;
};
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on INPUT_FIELD_DEFINITION

input MyType {
  myField: String! @max(foo: 10)
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on INPUT_FIELD_DEFINITION

input MyType {
  myField: String! @max(foo: 10)
}
`,
        fields: {},
        directives: {
            "MyType.myField": [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```