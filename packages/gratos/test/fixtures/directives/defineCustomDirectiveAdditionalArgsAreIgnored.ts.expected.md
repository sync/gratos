# directives/defineCustomDirectiveAdditionalArgsAreIgnored.ts

## Input

```ts title="directives/defineCustomDirectiveAdditionalArgsAreIgnored.ts"
import { GraphQLFieldResolver } from "graphql";

/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function customDirective(
  args: { someArg: string },
  _someArg: GraphQLFieldResolver<unknown, unknown>,
) {
  //
}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @customDirective(someArg: String!) on FIELD_DEFINITION
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @customDirective(someArg: String!) on FIELD_DEFINITION
`,
        fields: {}
    };
}
```