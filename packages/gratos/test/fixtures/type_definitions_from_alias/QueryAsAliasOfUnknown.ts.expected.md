# type_definitions_from_alias/QueryAsAliasOfUnknown.ts

## Input

```ts title="type_definitions_from_alias/QueryAsAliasOfUnknown.ts"
/** @gqlType */
type Query = unknown;

/** @gqlField */
export function foo(_: Query): string {
  return "foo";
}
```

## Output

### SDL

```graphql
type Query {
  foo: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { foo as queryFooResolver } from "./QueryAsAliasOfUnknown";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  foo: String
}
`,
        fields: {
            "Query.foo": {
                resolve(source) {
                    return queryFooResolver(source);
                }
            }
        }
    };
}
```