# top_level_fields/queryFieldWithExplicitlyDefinedQuery.ts

## Input

```ts title="top_level_fields/queryFieldWithExplicitlyDefinedQuery.ts"
/** @gqlQueryField */
export function greeting(): string {
  return "Hello world";
}

/**
 * I might want to explicitly define a type here to provide a description.
 *
 * @gqlType */
export type Query = unknown;
```

## Output

### SDL

```graphql
"""
I might want to explicitly define a type here to provide a description.
"""
type Query {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as queryGreetingResolver } from "./queryFieldWithExplicitlyDefinedQuery";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""
I might want to explicitly define a type here to provide a description.
"""
type Query {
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