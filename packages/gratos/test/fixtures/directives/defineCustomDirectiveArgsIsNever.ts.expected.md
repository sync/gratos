# directives/defineCustomDirectiveArgsIsNever.ts

## Input

```ts title="directives/defineCustomDirectiveArgsIsNever.ts"
import { GraphQLFieldResolver } from "graphql";

/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function customDirective(
  _: never,
  _someArg: GraphQLFieldResolver<unknown, unknown>,
) {
  //
}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @customDirective on FIELD_DEFINITION
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @customDirective on FIELD_DEFINITION
`,
        fields: {}
    };
}
```