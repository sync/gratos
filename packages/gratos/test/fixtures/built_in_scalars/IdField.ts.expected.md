# built_in_scalars/IdField.ts

## Input

```ts title="built_in_scalars/IdField.ts"
import { ID } from "../../../Types";

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  id(): ID {
    return "QUERY_ID";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  id: ID
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  id: ID
}
`,
        fields: {
            "SomeType.id": {
                resolve(source) {
                    return source.id();
                }
            }
        }
    };
}
```