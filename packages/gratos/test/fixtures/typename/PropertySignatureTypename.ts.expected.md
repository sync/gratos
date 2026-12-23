# typename/PropertySignatureTypename.ts

## Input

```ts title="typename/PropertySignatureTypename.ts"
/** @gqlType */
export class User implements IPerson {
  __typename: "User";
  /** @gqlField */
  name: string;
}

/** @gqlInterface */
export interface IPerson {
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

type User implements IPerson {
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

type User implements IPerson {
  name: String
}
`,
        fields: {}
    };
}
```