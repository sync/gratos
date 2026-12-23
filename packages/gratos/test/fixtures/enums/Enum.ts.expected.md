# enums/Enum.ts

## Input

```ts title="enums/Enum.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlEnum */
enum Enum {
  VALID = "VALID",
  INVALID = "INVALID",
}
```

## Output

### SDL

```graphql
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
        typeDefs: `enum Enum {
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