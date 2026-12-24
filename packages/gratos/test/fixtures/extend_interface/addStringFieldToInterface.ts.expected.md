# extend_interface/addStringFieldToInterface.ts

## Input

```ts title="extend_interface/addStringFieldToInterface.ts"
/** @gqlInterface */
interface IPerson {
  name: string;
  /** @gqlField */
  hello: string;
}

/** @gqlField */
export function greeting(person: IPerson): string {
  return `Hello ${person.name}!`;
}

/** @gqlType */
class User implements IPerson {
  __typename: "User";
  name: string;
  /** @gqlField */
  hello: string;
}

/** @gqlType */
class Admin implements IPerson {
  __typename: "Admin";
  name: string;
  /** @gqlField */
  hello: string;
}
```

## Output

### SDL

```graphql
interface IPerson {
  greeting: String
  hello: String
}

type Admin implements IPerson {
  greeting: String
  hello: String
}

type User implements IPerson {
  greeting: String
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as adminGreetingResolver, greeting as userGreetingResolver } from "./addStringFieldToInterface";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface IPerson {
  greeting: String
  hello: String
}

type Admin implements IPerson {
  greeting: String
  hello: String
}

type User implements IPerson {
  greeting: String
  hello: String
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