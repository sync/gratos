# todo/RedefineBuiltinScalar.ts

## Input

```ts title="todo/RedefineBuiltinScalar.ts"
/** @gqlScalar String */
export type MyUrl = string;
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