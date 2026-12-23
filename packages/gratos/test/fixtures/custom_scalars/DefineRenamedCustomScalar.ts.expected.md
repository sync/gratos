# custom_scalars/DefineRenamedCustomScalar.ts

## Input

```ts title="custom_scalars/DefineRenamedCustomScalar.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlScalar CustomName */
export type MyUrl = string;
```

## Output

### SDL

```graphql
scalar CustomName

type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyUrl as CustomNameInternal } from "./DefineRenamedCustomScalar";
export type SchemaConfig = {
    scalars: {
        CustomName: GqlScalar<CustomNameInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar CustomName

type SomeType {
  hello: String
}
`,
        fields: {},
        scalars: {
            CustomName: config.scalars.CustomName
        }
    };
}
```