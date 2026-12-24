# extend_type/fieldAsExportedAsyncArrowFunction.ts

## Input

```ts title="extend_type/fieldAsExportedAsyncArrowFunction.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField */
export const greeting = async (_: SomeType): Promise<string> => {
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
import { greeting as someTypeGreetingResolver } from "./fieldAsExportedAsyncArrowFunction";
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