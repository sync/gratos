# extend_type/defaultExport.ts

## Input

```ts title="extend_type/defaultExport.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField */
export default function greeting(_: SomeType): string {
  return `Hello World`;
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
import someTypeGreetingResolver from "./defaultExport";
import type { GratosSchema } from "grats";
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