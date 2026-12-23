# interfaces/InterfaceWithDeprecatedField.ts

## Input

```ts title="interfaces/InterfaceWithDeprecatedField.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): User {
    return new User();
  }
}

/** @gqlInterface */
interface IPerson {
  /** @gqlField
   * @deprecated Not used anymore
   */
  name?: string;
}

/** @gqlType */
class User implements IPerson {
  __typename = "User" as const;
  /** @gqlField */
  name?: string;
}
```

## Output

### SDL

```graphql
interface IPerson {
  name: String @deprecated(reason: "Not used anymore")
}

type SomeType {
  me: User
}

type User implements IPerson {
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface IPerson {
  name: String @deprecated(reason: "Not used anymore")
}

type SomeType {
  me: User
}

type User implements IPerson {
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