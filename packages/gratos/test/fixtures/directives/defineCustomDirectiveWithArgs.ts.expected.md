# directives/defineCustomDirectiveWithArgs.ts

## Input

```ts title="directives/defineCustomDirectiveWithArgs.ts"
/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function customDirective(arg: { someArg: string }) {}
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