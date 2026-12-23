# directives/defineCustomDirectiveRepeatable.ts

## Input

```ts title="directives/defineCustomDirectiveRepeatable.ts"
/**
 * This is my custom directive.
 * @gqlDirective repeatable on FIELD_DEFINITION
 */
function customDirective() {}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @customDirective repeatable on FIELD_DEFINITION
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @customDirective repeatable on FIELD_DEFINITION
`,
        fields: {}
    };
}
```