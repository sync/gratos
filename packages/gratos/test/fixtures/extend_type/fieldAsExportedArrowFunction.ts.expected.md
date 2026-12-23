# extend_type/fieldAsExportedArrowFunction.ts

## Input

```ts title="extend_type/fieldAsExportedArrowFunction.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField */
export const greeting = (_: SomeType): string => {
  return `Hello World`;
};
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
import { greeting as someTypeGreetingResolver } from "./fieldAsExportedArrowFunction";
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