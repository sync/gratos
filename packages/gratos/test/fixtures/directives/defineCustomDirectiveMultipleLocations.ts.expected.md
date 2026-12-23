# directives/defineCustomDirectiveMultipleLocations.ts

## Input

```ts title="directives/defineCustomDirectiveMultipleLocations.ts"
/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION | ARGUMENT_DEFINITION
 */
function customDirective() {}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @customDirective on FIELD_DEFINITION | ARGUMENT_DEFINITION
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @customDirective on FIELD_DEFINITION | ARGUMENT_DEFINITION
`,
        fields: {}
    };
}
```