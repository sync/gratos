# generics/scalarWithGeneric.ts

## Input

```ts title="generics/scalarWithGeneric.ts"
// T is not inspected by Grats, so this is fine.
/** @gqlScalar */
export type MyScalar<T> = T;
```

## Output

### SDL

```graphql
scalar MyScalar
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyScalar as MyScalarInternal } from "./scalarWithGeneric";
export type SchemaConfig = {
    scalars: {
        MyScalar: GqlScalar<MyScalarInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar MyScalar
`,
        fields: {},
        scalars: {
            MyScalar: config.scalars.MyScalar
        }
    };
}
```