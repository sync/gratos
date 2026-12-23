# field_definitions/ParameterPropertyFieldRenamed.ts

## Input

```ts title="field_definitions/ParameterPropertyFieldRenamed.ts"
/** @gqlType */
export default class SomeType {
  constructor(
    /** @gqlField hello */
    public foo: string,
  ) {}
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source) {
                    return source.foo;
                }
            }
        }
    };
}
```