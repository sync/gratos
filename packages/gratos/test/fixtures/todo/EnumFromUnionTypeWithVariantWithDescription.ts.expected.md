# todo/EnumFromUnionTypeWithVariantWithDescription.ts

## Input

```ts title="todo/EnumFromUnionTypeWithVariantWithDescription.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello: MyEnum;
}

/** @gqlEnum */
type MyEnum =
  /** VALIDATED! */
  | "VALID"
  /** INVALIDATED! */
  | "INVALID";
```

## Output

### SDL

```graphql
enum MyEnum {
  INVALID
  VALID
}

type SomeType {
  hello: MyEnum
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum MyEnum {
  INVALID
  VALID
}

type SomeType {
  hello: MyEnum
}
`,
        fields: {}
    };
}
```