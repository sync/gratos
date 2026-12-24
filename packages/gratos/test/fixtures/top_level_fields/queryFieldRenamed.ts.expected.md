# top_level_fields/queryFieldRenamed.ts

## Input

```ts title="top_level_fields/queryFieldRenamed.ts"
/** @gqlQueryField greeting */
export function greetz(): string {
  return "Hello world";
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
import { greetz as queryGreetingResolver } from "./queryFieldRenamed";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greeting: String
}
`,
        fields: {
            "Query.greeting": {
                resolve() {
                    return queryGreetingResolver();
                }
            }
        }
    };
}
```