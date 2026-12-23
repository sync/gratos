# type_definitions_from_alias/AliasOfUnknownDefinesType.ts

## Input

```ts title="type_definitions_from_alias/AliasOfUnknownDefinesType.ts"
/** @gqlType */
export type SomeType = unknown;

/** @gqlField */
export function greeting(_: SomeType): string {
  return "Hello world";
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
import { greeting as someTypeGreetingResolver } from "./AliasOfUnknownDefinesType";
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