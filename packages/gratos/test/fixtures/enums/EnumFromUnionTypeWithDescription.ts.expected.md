# enums/EnumFromUnionTypeWithDescription.ts

## Input

```ts title="enums/EnumFromUnionTypeWithDescription.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: MyEnum;
}

/**
 * Hello!
 * @gqlEnum
 */
type MyEnum = "VALID" | "INVALID";
```

## Output

### SDL

```graphql
"""Hello!"""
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
        typeDefs: `"""Hello!"""
enum MyEnum {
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