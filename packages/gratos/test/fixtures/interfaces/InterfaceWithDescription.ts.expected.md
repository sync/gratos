# interfaces/InterfaceWithDescription.ts

## Input

```ts title="interfaces/InterfaceWithDescription.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): User {
    return new User();
  }
}

/**
 * An interface describing the common elements of all people types.
 *
 * @gqlInterface
 */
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
"""An interface describing the common elements of all people types."""
interface IPerson {
  name: String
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
        typeDefs: `"""An interface describing the common elements of all people types."""
interface IPerson {
  name: String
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