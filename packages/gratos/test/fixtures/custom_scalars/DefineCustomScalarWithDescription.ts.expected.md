# custom_scalars/DefineCustomScalarWithDescription.ts

## Input

```ts title="custom_scalars/DefineCustomScalarWithDescription.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/**
 * Use this for URLs.
 * @gqlScalar
 */
export type MyUrl = string;
```

## Output

### SDL

```graphql
"""Use this for URLs."""
scalar MyUrl

type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyUrl as MyUrlInternal } from "./DefineCustomScalarWithDescription";
export type SchemaConfig = {
    scalars: {
        MyUrl: GqlScalar<MyUrlInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `"""Use this for URLs."""
scalar MyUrl

type SomeType {
  hello: String
}
`,
        fields: {},
        scalars: {
            MyUrl: config.scalars.MyUrl
        }
    };
}
```