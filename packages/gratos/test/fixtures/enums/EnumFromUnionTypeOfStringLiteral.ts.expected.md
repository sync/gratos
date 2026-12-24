# enums/EnumFromUnionTypeOfStringLiteral.ts

## Input

```ts title="enums/EnumFromUnionTypeOfStringLiteral.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: MyEnum;
}

/** @gqlEnum */
type MyEnum = "VALID";
```

## Output

### SDL

```graphql
enum MyEnum {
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