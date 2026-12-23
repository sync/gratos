# type_definitions_from_interface/InterfaceTypeImplementsInterface.ts

## Input

```ts title="type_definitions_from_interface/InterfaceTypeImplementsInterface.ts"
/** @gqlType */
export default interface User extends HasName {
  __typename: "User";
  /** @gqlField */
  hello: string;

  /** @gqlField */
  name: string;
}

/** @gqlInterface */
interface HasName {
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
interface HasName {
  name: String
}

type User implements HasName {
  hello: String
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface HasName {
  name: String
}

type User implements HasName {
  hello: String
  name: String
}
`,
        fields: {}
    };
}
```