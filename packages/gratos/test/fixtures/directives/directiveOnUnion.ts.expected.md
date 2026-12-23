# directives/directiveOnUnion.ts

## Input

```ts title="directives/directiveOnUnion.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on UNION
 */
export function max(args: { foo: Int }) {}

/**
 * @gqlUnion
 * @gqlAnnotate max(foo: 10)
 */
type MyUnion = A | B;

/**
 * @gqlType
 */
type A = {
  __typename: "A";
  /** @gqlField */
  myField: string;
};

/**
 * @gqlType
 */
type B = {
  __typename: "B";
  /** @gqlField */
  myField: string;
};
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on UNION

union MyUnion @max(foo: 10) = A | B

type A {
  myField: String
}

type B {
  myField: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on UNION

union MyUnion @max(foo: 10) = A | B

type A {
  myField: String
}

type B {
  myField: String
}
`,
        fields: {},
        directives: {
            MyUnion: [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```