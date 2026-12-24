# directives/gqlAnnotateOnNonGqlDocblock.ts

## Input

```ts title="directives/gqlAnnotateOnNonGqlDocblock.ts"
// Because @gqlAnnotate can go on argument definitions which don't have any
// `@gql` tag, we can't report this as an error for now.

/**
 * @gqlAnnotate max(foo: ["a", "b"])
 */
export function foo() {}
```

## Output

### SDL

```graphql

```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `
`,
        fields: {}
    };
}
```