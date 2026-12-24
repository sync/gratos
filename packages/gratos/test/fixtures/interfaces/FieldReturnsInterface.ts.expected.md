# interfaces/FieldReturnsInterface.ts

## Input

```ts title="interfaces/FieldReturnsInterface.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): IPerson {
    return new User();
  }
}

/** @gqlInterface Person */
interface IPerson {
  /** @gqlField */
  name: string;
}

/** @gqlType */
class User implements IPerson {
  __typename = "User" as const;
  /** @gqlField */
  name: string;
}
```

## Output

### SDL

```graphql
interface Person {
  name: String
}

type SomeType {
  me: Person
}

type User implements Person {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Person {
  name: String
}

type SomeType {
  me: Person
}

type User implements Person {
  name: String
}
`,
        fields: {
            "SomeType.me": {
                resolve(source) {
                    return source.me();
                }
            }
        }
    };
}
```