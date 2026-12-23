# default_values/DefaultArgumentNumberLiteral.ts

## Input

```ts title="default_values/DefaultArgumentNumberLiteral.ts"
import { Float, Int } from "../../../Types";

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  intField({ count = 10 }: { count: Int }): string {
    return `${count} world!`;
  }
  /** @gqlField */
  floatField({ scale = 10.0 }: { scale: Float }): string {
    return `${scale} world!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  floatField(scale: Float! = 10): String
  intField(count: Int! = 10): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  floatField(scale: Float! = 10): String
  intField(count: Int! = 10): String
}
`,
        fields: {
            "SomeType.floatField": {
                resolve(source, args) {
                    return source.floatField(args);
                }
            },
            "SomeType.intField": {
                resolve(source, args) {
                    return source.intField(args);
                }
            }
        }
    };
}
```