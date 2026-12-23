# directives/undefinedDirectiveWithoutArgs.ts

## Input

```ts title="directives/undefinedDirectiveWithoutArgs.ts"
/**
 * @gqlQueryField
 * @myDirective This will be ignored and assumed to be a TypeScript tag
 */
export function myQueryField(): string {
  return "myQueryField";
}
```

## Output

### SDL

```graphql
type Query {
  myQueryField: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { myQueryField as queryMyQueryFieldResolver } from "./undefinedDirectiveWithoutArgs";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  myQueryField: String
}
`,
        fields: {
            "Query.myQueryField": {
                resolve() {
                    return queryMyQueryFieldResolver();
                }
            }
        }
    };
}
```