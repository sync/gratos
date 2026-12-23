# resolver_info/FunctionWithInfoValue.ts

## Input

```ts title="resolver_info/FunctionWithInfoValue.ts"
import { GqlInfo } from "../../../Types";

/** @gqlField */
export function greetz(_: Query, info: GqlInfo): string {
  return "Hello";
}

/** @gqlType */
type Query = unknown;
```

## Output

### SDL

```graphql
type Query {
  greetz: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greetz as queryGreetzResolver } from "./FunctionWithInfoValue";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greetz: String
}
`,
        fields: {
            "Query.greetz": {
                resolve(source, _args, _context, info) {
                    return queryGreetzResolver(source, info);
                }
            }
        }
    };
}
```