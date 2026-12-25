# directives/unnamedDirectives.ts

## Input

```ts title="directives/unnamedDirectives.ts"
/** @gqlDirective repeatable FIELD_DEFINITION */
export function withoutOn() {}

/** @gqlDirective , on FIELD_DEFINITION */
export function afterComma() {}

/**
 * @gqlDirective # A comment of GraphQL
 * on FIELD_DEFINITION
 */
export function afterComment() {}

/**
 * @gqlQueryField
 * @gqlAnnotate withoutOn
 * @gqlAnnotate withoutOn
 * @gqlAnnotate afterComma
 * @gqlAnnotate afterComment
 */
export function greet(): string {
  return "Hello";
}
```

## Output

### SDL

```graphql
directive @afterComma on FIELD_DEFINITION

directive @afterComment on FIELD_DEFINITION

directive @withoutOn repeatable on FIELD_DEFINITION

type Query {
  greet: String @afterComma @afterComment @withoutOn @withoutOn
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greet as queryGreetResolver } from "./unnamedDirectives";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `directive @afterComma on FIELD_DEFINITION

directive @afterComment on FIELD_DEFINITION

directive @withoutOn repeatable on FIELD_DEFINITION

type Query {
  greet: String @afterComma @afterComment @withoutOn @withoutOn
}
`,
        fields: {
            "Query.greet": {
                resolve() {
                    return queryGreetResolver();
                }
            }
        },
        directives: {
            "Query.greet": [
                {
                    name: "afterComma",
                    args: {}
                },
                {
                    name: "afterComment",
                    args: {}
                },
                {
                    name: "withoutOn",
                    args: {}
                },
                {
                    name: "withoutOn",
                    args: {}
                }
            ]
        }
    };
}
```