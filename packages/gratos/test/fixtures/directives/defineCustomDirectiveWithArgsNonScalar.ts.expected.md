# directives/defineCustomDirectiveWithArgsNonScalar.ts

## Input

```ts title="directives/defineCustomDirectiveWithArgsNonScalar.ts"
/** @gqlInput */
type SomeInput = {
  someField: string;
};

/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function customDirective(args: { someArg: SomeInput }) {}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @customDirective(someArg: SomeInput!) on FIELD_DEFINITION

input SomeInput {
  someField: String!
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @customDirective(someArg: SomeInput!) on FIELD_DEFINITION

input SomeInput {
  someField: String!
}
`,
        fields: {}
    };
}
```