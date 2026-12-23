# enums/EnumFromUnionType.ts

## Input

```ts title="enums/EnumFromUnionType.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: MyEnum;
}

/** @gqlEnum */
type MyEnum = "VALID" | "INVALID";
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