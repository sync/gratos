# extend_type/addFieldWithDescription.ts

## Input

```ts title="extend_type/addFieldWithDescription.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/**
 * Best field ever!
 * @gqlField
 */
export function greeting(_: SomeType): string {
  return "Hello world!";
}
```

## Output

### SDL

```graphql
type SomeType {
  """Best field ever!"""
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as someTypeGreetingResolver } from "./addFieldWithDescription";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  """Best field ever!"""
  greeting: String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source) {
                    return someTypeGreetingResolver(source);
                }
            }
        }
    };
}
```