# extend_type/fieldAsExportedArrowFunctionPositionalArgs.ts

## Input

```ts title="extend_type/fieldAsExportedArrowFunctionPositionalArgs.ts"
/** @gqlType */
class SomeType {
  // No fields
}

/** @gqlField */
export const greeting = (_: SomeType, name: string): string => {
  return `Hello ${name}`;
};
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
import { greeting as someTypeGreetingResolver } from "./fieldAsExportedArrowFunctionPositionalArgs";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting(name: String!): String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source, args) {
                    return someTypeGreetingResolver(source, args.name);
                }
            }
        }
    };
}
```