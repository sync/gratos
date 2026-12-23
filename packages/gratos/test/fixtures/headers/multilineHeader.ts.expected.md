# headers/multilineHeader.ts

## Input

```ts title="headers/multilineHeader.ts"
// {"schemaHeader": ["# Generated SDL\n", "# multi-line"], "tsSchemaHeader": ["// Generated TS\n", "// multi-line"]}
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello: string;
}
```

## Output

### SDL

```graphql
# Generated SDL

# multi-line

type SomeType {
  hello: String
}
```

### TypeScript

```ts
// Generated TS

// multi-line

import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```