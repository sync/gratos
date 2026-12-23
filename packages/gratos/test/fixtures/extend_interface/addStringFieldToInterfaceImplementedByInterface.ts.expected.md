# extend_interface/addStringFieldToInterfaceImplementedByInterface.ts

## Input

```ts title="extend_interface/addStringFieldToInterfaceImplementedByInterface.ts"
/** @gqlField */
export function greeting(thing: IThing): string {
  return `Hello ${thing.name}!`;
}

/** @gqlInterface */
interface IThing {
  name: string;
  // Should have greeting added
}

/**
 * @gqlInterface
 */
interface IPerson extends IThing {
  name: string;
  // Should have greeting added
}

/** @gqlType */
class User implements IPerson, IThing {
  __typename: "User";
  name: string;
  // Should have greeting added
}

/** @gqlType */
class Admin implements IPerson, IThing {
  __typename: "Admin";
  name: string;
  // Should have greeting added
}
```

## Output

### SDL

```graphql
interface IPerson implements IThing {
  greeting: String
}

interface IThing {
  greeting: String
}

type Admin implements IPerson & IThing {
  greeting: String
}

type User implements IPerson & IThing {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as adminGreetingResolver, greeting as userGreetingResolver } from "./addStringFieldToInterfaceImplementedByInterface";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface IPerson implements IThing {
  greeting: String
}

interface IThing {
  greeting: String
}

type Admin implements IPerson & IThing {
  greeting: String
}

type User implements IPerson & IThing {
  greeting: String
}
`,
        fields: {
            "Admin.greeting": {
                resolve(source) {
                    return adminGreetingResolver(source);
                }
            },
            "User.greeting": {
                resolve(source) {
                    return userGreetingResolver(source);
                }
            }
        }
    };
}
```