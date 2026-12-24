# interfaces/InterfaceFieldWithDescriptionThatDiffersFromType.ts

## Input

```ts title="interfaces/InterfaceFieldWithDescriptionThatDiffersFromType.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  me(): User {
    return new User();
  }
}

/** @gqlInterface */
interface IPerson {
  /**
   * The person's name
   * @gqlField
   */
  name: string;
}

/** @gqlType */
class User implements IPerson {
  __typename = "User" as const;
  /**
   * The user's name
   * @gqlField
   */
  name: string;
}
```

## Output

### SDL

```graphql
interface IPerson {
  """The person's name"""
  name: String
}

type SomeType {
  me: User
}

type User implements IPerson {
  """The user's name"""
  name: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface IPerson {
  """The person's name"""
  name: String
}

type SomeType {
  me: User
}

type User implements IPerson {
  """The user's name"""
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