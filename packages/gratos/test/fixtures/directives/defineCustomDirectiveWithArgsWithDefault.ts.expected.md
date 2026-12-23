# directives/defineCustomDirectiveWithArgsWithDefault.ts

## Input

```ts title="directives/defineCustomDirectiveWithArgsWithDefault.ts"
/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function customDirective({ someArg = "Hello" }: { someArg: string }) {}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @customDirective(someArg: String! = "Hello") on FIELD_DEFINITION
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @customDirective(someArg: String! = "Hello") on FIELD_DEFINITION
`,
        fields: {}
    };
}
```