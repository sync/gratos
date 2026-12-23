# field_definitions/RenamedFieldWithArgs.ts

## Input

```ts title="field_definitions/RenamedFieldWithArgs.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField greetz */
  hello(args: { greeting: string }): string {
    return `${args.greeting} world!`;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  greetz(greeting: String!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greetz(greeting: String!): String
}
`,
        fields: {
            "SomeType.greetz": {
                resolve(source, args) {
                    return source.hello(args);
                }
            }
        }
    };
}
```