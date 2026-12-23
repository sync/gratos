# default_values/DefaultArgumentBooleanLiteral.ts

## Input

```ts title="default_values/DefaultArgumentBooleanLiteral.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  someField1({ greet = false }: { greet?: boolean | null }): string {
    if (!greet) return "";
    return "hello";
  }

  /** @gqlField */
  someField2({ greet = true }: { greet?: boolean | null }): string {
    if (!greet) return "";
    return "hello";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  someField1(greet: Boolean = false): String
  someField2(greet: Boolean = true): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  someField1(greet: Boolean = false): String
  someField2(greet: Boolean = true): String
}
`,
        fields: {
            "SomeType.someField1": {
                resolve(source, args) {
                    return source.someField1(args);
                }
            },
            "SomeType.someField2": {
                resolve(source, args) {
                    return source.someField2(args);
                }
            }
        }
    };
}
```