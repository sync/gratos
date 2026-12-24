# interfaces/extendInterfaceWithNonGqlType.ts

## Input

```ts title="interfaces/extendInterfaceWithNonGqlType.ts"
interface IThing {
  name: string;
}

/**
 * @gqlInterface
 */
export interface IPerson extends IThing {
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
interface IPerson {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface IPerson {
  name: String
}
`,
        fields: {}
    };
}
```