# directives/directiveOnScalar.ts

## Input

```ts title="directives/directiveOnScalar.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on SCALAR
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlScalar
 * @gqlAnnotate max(foo: 10)
 */
export type MyScalar = string;
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on SCALAR

scalar MyScalar @max(foo: 10)
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyScalar as MyScalarInternal } from "./directiveOnScalar";
export type SchemaConfig = {
    scalars: {
        MyScalar: GqlScalar<MyScalarInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on SCALAR

scalar MyScalar @max(foo: 10)
`,
        fields: {},
        scalars: {
            MyScalar: config.scalars.MyScalar
        },
        directives: {
            MyScalar: [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```