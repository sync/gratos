# extend_type/addDeprecatedField.ts

## Input

```ts title="extend_type/addDeprecatedField.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/**
 * @gqlField
 * @deprecated Because reasons
 */
export function greeting(query: SomeType): string {
  return "Hello world!";
}
```

## Output

### SDL

```graphql
type SomeType {
  greeting: String @deprecated(reason: "Because reasons")
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as someTypeGreetingResolver } from "./addDeprecatedField";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting: String @deprecated(reason: "Because reasons")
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