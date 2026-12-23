# extend_type/addRenamedFieldToSomeType.ts

## Input

```ts title="extend_type/addRenamedFieldToSomeType.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField hello */
export function greeting(_: SomeType): string {
  return "Hello world!";
}
```

## Output

### SDL

```graphql
type SomeType {
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as someTypeHelloResolver } from "./addRenamedFieldToSomeType";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello: String
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source) {
                    return someTypeHelloResolver(source);
                }
            }
        }
    };
}
```