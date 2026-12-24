# directives/defineCustomDirectiveCustomName.ts

## Input

```ts title="directives/defineCustomDirectiveCustomName.ts"
/**
 * This is my custom directive.
 * @gqlDirective aBetterName on FIELD_DEFINITION
 */
export function customDirective() {}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @aBetterName on FIELD_DEFINITION
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @aBetterName on FIELD_DEFINITION
`,
        fields: {}
    };
}
```