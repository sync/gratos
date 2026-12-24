# field_definitions/MethodSignatureOnInterface.ts

## Input

```ts title="field_definitions/MethodSignatureOnInterface.ts"
/** @gqlInterface */
interface ICarly {
  /** @gqlField */
  name(): string;
}
```

## Output

### SDL

```graphql
interface ICarly {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface ICarly {
  name: String
}
`,
        fields: {}
    };
}
```