# type_definitions/TypeFromClassDefinitionImplementsMultipleInterfaces.ts

## Input

```ts title="type_definitions/TypeFromClassDefinitionImplementsMultipleInterfaces.ts"
/** @gqlInterface Node */
interface GqlNode {
  /** @gqlField */
  id: string;
}

/** @gqlInterface */
interface Person {
  /** @gqlField */
  hello: string;
}

/** @gqlType */
export default class User implements Person, GqlNode {
  readonly __typename = "User" as const;
  /** @gqlField */
  hello: string;

  /** @gqlField */
  id: string;
}
```

## Output

### SDL

```graphql
interface Node {
  id: String
}

interface Person {
  hello: String
}

type User implements Node & Person {
  hello: String
  id: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Node {
  id: String
}

interface Person {
  hello: String
}

type User implements Node & Person {
  hello: String
  id: String
}
`,
        fields: {}
    };
}
```