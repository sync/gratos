# enums/EnumWithDescription.ts

## Input

```ts title="enums/EnumWithDescription.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/**
 * World's best enum.
 *
 * @gqlEnum
 */
enum Enum {
  VALID = "VALID",
  INVALID = "INVALID",
}
```

## Output

### SDL

```graphql
"""World's best enum."""
enum Enum {
  INVALID
  VALID
}

type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""World's best enum."""
enum Enum {
  INVALID
  VALID
}

type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```