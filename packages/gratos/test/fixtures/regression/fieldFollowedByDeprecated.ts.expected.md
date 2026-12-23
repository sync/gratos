# regression/fieldFollowedByDeprecated.ts

## Input

```ts title="regression/fieldFollowedByDeprecated.ts"
/** @gqlType */
class User {
  /**
   * @gqlField name
   * @deprecated
   */
  graphQLName(): string {
    return "Sup";
  }
}
```

## Output

### SDL

```graphql
type User {
  name: String @deprecated
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type User {
  name: String @deprecated
}
`,
        fields: {
            "User.name": {
                resolve(source) {
                    return source.graphQLName();
                }
            }
        }
    };
}
```