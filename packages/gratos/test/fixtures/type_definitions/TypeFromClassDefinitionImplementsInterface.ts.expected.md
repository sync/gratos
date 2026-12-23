# type_definitions/TypeFromClassDefinitionImplementsInterface.ts

## Input

```ts title="type_definitions/TypeFromClassDefinitionImplementsInterface.ts"
/** @gqlInterface */
interface Person {
  /** @gqlField */
  hello: string;
}

/** @gqlType */
export default class User implements Person {
  readonly __typename = "User" as const;
  /** @gqlField */
  hello: string;
}
```

## Output

### SDL

```graphql
interface Person {
  hello: String
}

type User implements Person {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Person {
  hello: String
}

type User implements Person {
  hello: String
}
`,
        fields: {}
    };
}
```