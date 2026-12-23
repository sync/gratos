# custom_scalars/DefineCustomScalar.ts

## Input

```ts title="custom_scalars/DefineCustomScalar.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlScalar */
export type MyUrl = string;
```

## Output

### SDL

```graphql
scalar MyUrl

type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyUrl as MyUrlInternal } from "./DefineCustomScalar";
export type SchemaConfig = {
    scalars: {
        MyUrl: GqlScalar<MyUrlInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar MyUrl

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