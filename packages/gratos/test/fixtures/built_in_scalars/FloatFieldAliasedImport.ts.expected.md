# built_in_scalars/FloatFieldAliasedImport.ts

## Input

```ts title="built_in_scalars/FloatFieldAliasedImport.ts"
import { Float as LocalFloat } from "../../../Types";

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  ratio(): LocalFloat {
    return 10;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  ratio: Float
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  ratio: Float
}
`,
        fields: {
            "SomeType.ratio": {
                resolve(source) {
                    return source.ratio();
                }
            }
        }
    };
}
```