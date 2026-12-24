# built_in_scalars/FloatField.ts

## Input

```ts title="built_in_scalars/FloatField.ts"
import { Float } from "../../../Types";

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  ratio(): Float {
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