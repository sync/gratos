# field_definitions/GetAcessorField.ts

## Input

```ts title="field_definitions/GetAcessorField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  get hello(): string {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String
}
```

### TypeScript

```ts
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