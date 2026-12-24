# interfaces/InterfaceImplementsInterface.ts

## Input

```ts title="interfaces/InterfaceImplementsInterface.ts"
/** @gqlInterface Node */
interface GqlNode {
  /** @gqlField */
  id: string;
}

/** @gqlInterface */
interface Person {
  /** @gqlField */
  name: string;
}

/** @gqlInterface */
interface Actor extends GqlNode, Person {
  /** @gqlField */
  id: string;
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
interface Actor implements Node & Person {
  id: String
  name: String
}

interface Node {
  id: String
}

interface Person {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Actor implements Node & Person {
  id: String
  name: String
}

interface Node {
  id: String
}

interface Person {
  name: String
}
`,
        fields: {}
    };
}
```