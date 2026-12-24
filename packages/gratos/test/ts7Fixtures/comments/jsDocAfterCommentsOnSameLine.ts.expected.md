# comments/jsDocAfterCommentsOnSameLine.ts

## Input

```ts title="comments/jsDocAfterCommentsOnSameLine.ts"
// A line comment.
/* A block comment. */ /** @gqlQueryField */
export function hello(): string {
  return "Hello";
}

/** Prefix. */ /* A block comment. */ /** @gqlQueryField */
export function goodbye(): string {
  return "Goodbye";
}
```

## Output

### SDL

```graphql
type Query {
  goodbye: String
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { goodbye as queryGoodbyeResolver, hello as queryHelloResolver } from "./jsDocAfterCommentsOnSameLine";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  goodbye: String
  hello: String
}
`,
        fields: {
            "Query.goodbye": {
                resolve() {
                    return queryGoodbyeResolver();
                }
            },
            "Query.hello": {
                resolve() {
                    return queryHelloResolver();
                }
            }
        }
    };
}
```