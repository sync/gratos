# top_level_fields/queryField.ts

## Input

```ts title="top_level_fields/queryField.ts"
/** @gqlQueryField */
export function greeting(): string {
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
import { greeting as queryGreetingResolver } from "./queryField";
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