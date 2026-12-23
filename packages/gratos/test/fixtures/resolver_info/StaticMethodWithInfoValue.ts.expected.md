# resolver_info/StaticMethodWithInfoValue.ts

## Input

```ts title="resolver_info/StaticMethodWithInfoValue.ts"
import { GqlInfo } from "../../../Types";

/** @gqlType */
export class SomeType {
  /** @gqlField */
  someField: string;

  /** @gqlField greeting */
  static greetz(_: Query, info: GqlInfo): string {
    return "Hello";
  }
}

/** @gqlType */
type Query = unknown;
```

## Output

### SDL

```graphql
type Query {
  greeting: String
}

type SomeType {
  someField: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { SomeType as queryGreetingResolver } from "./StaticMethodWithInfoValue";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greeting: String
}

type SomeType {
  someField: String
}
`,
        fields: {
            "Query.greeting": {
                resolve(source, _args, _context, info) {
                    return queryGreetingResolver.greetz(source, info);
                }
            }
        }
    };
}
```