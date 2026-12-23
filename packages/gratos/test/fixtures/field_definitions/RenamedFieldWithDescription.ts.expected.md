# field_definitions/RenamedFieldWithDescription.ts

## Input

```ts title="field_definitions/RenamedFieldWithDescription.ts"
/** @gqlType */
class SomeType {
  /**
   * Number 1 greeting.
   *
   * @gqlField greeting
   */
  somePropertyField: string;

  /**
   * Number 1 salutation.
   *
   * @gqlField salutaion
   */
  someMethodField(): string {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  """Number 1 greeting."""
  greeting: String
  """Number 1 salutation."""
  salutaion: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  """Number 1 greeting."""
  greeting: String
  """Number 1 salutation."""
  salutaion: String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source) {
                    return source.somePropertyField;
                }
            },
            "SomeType.salutaion": {
                resolve(source) {
                    return source.someMethodField();
                }
            }
        }
    };
}
```