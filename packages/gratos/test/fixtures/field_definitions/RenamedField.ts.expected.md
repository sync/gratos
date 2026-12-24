# field_definitions/RenamedField.ts

## Input

```ts title="field_definitions/RenamedField.ts"
/** @gqlType */
class SomeType {
  /** @gqlField greeting */
  somePropertyField: string;

  /** @gqlField salutaion */
  someMethodField(): string {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  greeting: String
  salutaion: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting: String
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