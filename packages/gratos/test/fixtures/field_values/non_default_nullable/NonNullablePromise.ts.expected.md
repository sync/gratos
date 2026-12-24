# field_values/non_default_nullable/NonNullablePromise.ts

## Input

```ts title="field_values/non_default_nullable/NonNullablePromise.ts"
// { "nullableByDefault": false }
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): Promise<string> {
    return Promise.resolve("Hello world!");
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String!
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String!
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