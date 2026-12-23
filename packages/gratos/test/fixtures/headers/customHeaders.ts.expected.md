# headers/customHeaders.ts

## Input

```ts title="headers/customHeaders.ts"
// {"schemaHeader": "# Generated SDL", "tsSchemaHeader": "// Generated TS"}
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

type SomeType {
  hello: String
}
```

### TypeScript

```ts
// Generated TS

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