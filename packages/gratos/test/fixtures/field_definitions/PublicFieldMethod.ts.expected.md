# field_definitions/PublicFieldMethod.ts

## Input

```ts title="field_definitions/PublicFieldMethod.ts"
/** @gqlType */
export class User {
  /** @gqlField */
  public greet(): string {
    return "Hello";
  }
}
```

## Output

### SDL

```graphql
type User {
  greet: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type User {
  greet: String
}
`,
        fields: {
            "User.greet": {
                resolve(source) {
                    return source.greet();
                }
            }
        }
    };
}
```