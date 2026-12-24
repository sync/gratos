# built_in_scalars/IntField.ts

## Input

```ts title="built_in_scalars/IntField.ts"
import { Int } from "../../../Types";

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  age(): Int {
    return 10;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  age: Int
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  age: Int
}
`,
        fields: {
            "SomeType.age": {
                resolve(source) {
                    return source.age();
                }
            }
        }
    };
}
```