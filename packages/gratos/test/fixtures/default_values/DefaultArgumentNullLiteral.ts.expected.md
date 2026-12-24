# default_values/DefaultArgumentNullLiteral.ts

## Input

```ts title="default_values/DefaultArgumentNullLiteral.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  someField1({ hello = null }: { hello?: string | null }): string {
    if (hello === null) return "hello";
    return "hello";
  }
  /** @gqlField */
  someField2({ hello = undefined }: { hello?: string | undefined }): string {
    if (hello === null) return "hello";
    return "hello";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  someField1(hello: String = null): String
  someField2(hello: String = null): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  someField1(hello: String = null): String
  someField2(hello: String = null): String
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