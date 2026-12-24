# extend_type/addFieldWithArguments.ts

## Input

```ts title="extend_type/addFieldWithArguments.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField */
export function greeting(_: SomeType, args: { name: string }): string {
  return `Hello ${args.name}!`;
}
```

## Output

### SDL

```graphql
type SomeType {
  greeting(name: String!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as someTypeGreetingResolver } from "./addFieldWithArguments";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting(name: String!): String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source, args) {
                    return someTypeGreetingResolver(source, args);
                }
            }
        }
    };
}
```