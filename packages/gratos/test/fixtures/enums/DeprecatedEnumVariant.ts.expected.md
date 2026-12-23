# enums/DeprecatedEnumVariant.ts

## Input

```ts title="enums/DeprecatedEnumVariant.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlEnum */
enum Enum {
  /**
   * Valid enum value.
   * @deprecated Use something else.
   */
  VALID = "VALID",
  /** Invalid enum value. */
  INVALID = "INVALID",
}
```

## Output

### SDL

```graphql
enum Enum {
  """Invalid enum value."""
  INVALID
  """Valid enum value."""
  VALID @deprecated(reason: "Use something else.")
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
        typeDefs: `enum Enum {
  """Invalid enum value."""
  INVALID
  """Valid enum value."""
  VALID @deprecated(reason: "Use something else.")
}

type SomeType {
  hello: String
}
`,
        fields: {}
    };
}
```