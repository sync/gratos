# directives/defineCustomDirective.ts

## Input

```ts title="directives/defineCustomDirective.ts"
/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function customDirective() {}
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