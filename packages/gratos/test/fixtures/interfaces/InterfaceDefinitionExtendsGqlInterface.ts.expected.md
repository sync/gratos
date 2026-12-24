# interfaces/InterfaceDefinitionExtendsGqlInterface.ts

## Input

```ts title="interfaces/InterfaceDefinitionExtendsGqlInterface.ts"
import { Int } from "../../../Types";

/** @gqlInterface */
interface Mammal {
  /** @gqlField */
  legs: Int;
}

/** @gqlInterface */
export interface Person extends Mammal {
  /** @gqlField */
  name: string;

  /** @gqlField */
  legs: Int;
}

/** @gqlInterface */
export interface User extends Mammal, Person {
  __typename: "User";

  /** @gqlField */
  name: string;

  /** @gqlField */
  legs: Int;
}
```

## Output

### SDL

```graphql
interface Mammal {
  legs: Int
}

interface Person implements Mammal {
  legs: Int
  name: String
}

interface User implements Mammal & Person {
  legs: Int
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Mammal {
  legs: Int
}

interface Person implements Mammal {
  legs: Int
  name: String
}

interface User implements Mammal & Person {
  legs: Int
  name: String
}
`,
        fields: {}
    };
}
```