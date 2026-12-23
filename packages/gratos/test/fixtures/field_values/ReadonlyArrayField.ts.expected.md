# field_values/ReadonlyArrayField.ts

## Input

```ts title="field_values/ReadonlyArrayField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): ReadonlyArray<string> {
    return ["Hello world!"];
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: [String!]
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: [String!]
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source) {
                    return source.hello();
                }
            }
        }
    };
}
```