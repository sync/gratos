# extend_type/optionalModelType.ts

## Input

```ts title="extend_type/optionalModelType.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField */
export function greeting(
  // A bit odd that this is optional, but it's fine, since we will always call
  // it with a non-null value
  q?: SomeType,
): string {
  if (q == null) {
    return "Out!";
  }
  return "Hello world!";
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
import { greeting as someTypeGreetingResolver } from "./optionalModelType";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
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