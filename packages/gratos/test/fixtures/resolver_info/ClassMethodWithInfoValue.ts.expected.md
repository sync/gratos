# resolver_info/ClassMethodWithInfoValue.ts

## Input

```ts title="resolver_info/ClassMethodWithInfoValue.ts"
import { GqlInfo } from "../../../Types";

/** @gqlType */
export class SomeType {
  /** @gqlField greeting */
  greetz(info: GqlInfo): string {
    return "Hello";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting: String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source, _args, _context, info) {
                    return source.greetz(info);
                }
            }
        }
    };
}
```