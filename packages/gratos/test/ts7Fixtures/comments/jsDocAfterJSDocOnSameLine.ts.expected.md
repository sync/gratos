# comments/jsDocAfterJSDocOnSameLine.ts

## Input

```ts title="comments/jsDocAfterJSDocOnSameLine.ts"
/** Prefix. */ /** @gqlQueryField */
export function hello(): string {
  return "Hello";
}
```

## Output

### SDL

```graphql
type Query {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./jsDocAfterJSDocOnSameLine";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  hello: String
}
`,
        fields: {
            "Query.hello": {
                resolve() {
                    return queryHelloResolver();
                }
            }
        }
    };
}
```