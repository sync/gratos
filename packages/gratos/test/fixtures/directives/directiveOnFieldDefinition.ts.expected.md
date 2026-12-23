# directives/directiveOnFieldDefinition.ts

## Input

```ts title="directives/directiveOnFieldDefinition.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on FIELD_DEFINITION
 */
export function max(args: { foo: Int }) {}

/**
 * All likes in the system. Note that there is no guarantee of order.
 * @gqlQueryField
 * @gqlAnnotate max(foo: 10)
 */
export function likes(args: { first?: Int | null }): string {
  return "hello";
}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on FIELD_DEFINITION

type Query {
  """All likes in the system. Note that there is no guarantee of order."""
  likes(first: Int): String @max(foo: 10)
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { likes as queryLikesResolver } from "./directiveOnFieldDefinition";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on FIELD_DEFINITION

type Query {
  """All likes in the system. Note that there is no guarantee of order."""
  likes(first: Int): String @max(foo: 10)
}
`,
        fields: {
            "Query.likes": {
                resolve(_source, args) {
                    return queryLikesResolver(args);
                }
            }
        },
        directives: {
            "Query.likes": [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```