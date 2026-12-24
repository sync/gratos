# top_level_fields/queryFieldOnStaticMethod.ts

## Input

```ts title="top_level_fields/queryFieldOnStaticMethod.ts"
export class SomeNonGraphQLClass {
  /** @gqlQueryField */
  static greeting(): string {
    return "Hello world";
  }
}
```

## Output

### SDL

```graphql
type Query {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { SomeNonGraphQLClass as queryGreetingResolver } from "./queryFieldOnStaticMethod";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greeting: String
}
`,
        fields: {
            "Query.greeting": {
                resolve() {
                    return queryGreetingResolver.greeting();
                }
            }
        }
    };
}
```