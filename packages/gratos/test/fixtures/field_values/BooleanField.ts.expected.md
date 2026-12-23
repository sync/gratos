# field_values/BooleanField.ts

## Input

```ts title="field_values/BooleanField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  haveBeenGreeted(): boolean {
    return false;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  haveBeenGreeted: Boolean
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  haveBeenGreeted: Boolean
}
`,
        fields: {
            "SomeType.haveBeenGreeted": {
                resolve(source) {
                    return source.haveBeenGreeted();
                }
            }
        }
    };
}
```