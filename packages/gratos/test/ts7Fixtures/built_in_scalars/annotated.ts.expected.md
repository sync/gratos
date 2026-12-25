# built_in_scalars/annotated.ts

## Input

```ts title="built_in_scalars/annotated.ts"
// The definition of a built-in scalar is left out of the schema, with its directives.

/** @gqlDirective on SCALAR */
export function note(args: { text: string }) {}

/**
 * @gqlScalar String
 * @gqlAnnotate note(text: "Ours")
 * @gqlAnnotate specifiedBy(url: "https://example.com")
 */
export type Text = string;

/** @gqlQueryField */
export function text(): Text {
  return "";
}
```

## Output

### SDL

```graphql
directive @note(text: String!) on SCALAR

type Query {
  text: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { text as queryTextResolver } from "./annotated";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `directive @note(text: String!) on SCALAR

type Query {
  text: String
}
`,
        fields: {
            "Query.text": {
                resolve() {
                    return queryTextResolver();
                }
            }
        }
    };
}
```