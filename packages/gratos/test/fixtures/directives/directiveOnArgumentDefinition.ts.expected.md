# directives/directiveOnArgumentDefinition.ts

## Input

```ts title="directives/directiveOnArgumentDefinition.ts"
import { Int } from "../../../Types";
/**
 * This is my custom directive.
 * @gqlDirective on ARGUMENT_DEFINITION
 */
export function max(args: { foo: Int }) {}

/**
 * All likes in the system. Note that there is no guarantee of order.
 * @gqlQueryField */
export function likes(args: {
  /** @gqlAnnotate max(foo: 10) */
  first?: Int | null;
}): string {
  return "hello";
}
```

## Output

### SDL

```graphql
"""This is my custom directive."""
directive @max(foo: Int!) on ARGUMENT_DEFINITION

type Query {
  """All likes in the system. Note that there is no guarantee of order."""
  likes(first: Int @max(foo: 10)): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { likes as queryLikesResolver } from "./directiveOnArgumentDefinition";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""This is my custom directive."""
directive @max(foo: Int!) on ARGUMENT_DEFINITION

type Query {
  """All likes in the system. Note that there is no guarantee of order."""
  likes(first: Int @max(foo: 10)): String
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
            "Query.likes(first:)": [{
                    name: "max",
                    args: {
                        foo: 10
                    }
                }]
        }
    };
}
```