# field_values/OptionalFields.ts

## Input

```ts title="field_values/OptionalFields.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): string | void {
    return "Hello world!";
  }
  /** @gqlField */
  goodbye(): string | null {
    return "Hello world!";
  }
  /** @gqlField */
  farewell(): string | null | void | undefined {
    return "Hello world!";
  }
  /** @gqlField */
  async adieu(): Promise<string | null | void> {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  adieu: String
  farewell: String
  goodbye: String
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  adieu: String
  farewell: String
  goodbye: String
  hello: String
}
`,
        fields: {
            "SomeType.adieu": {
                resolve(source) {
                    return source.adieu();
                }
            },
            "SomeType.farewell": {
                resolve(source) {
                    return source.farewell();
                }
            },
            "SomeType.goodbye": {
                resolve(source) {
                    return source.goodbye();
                }
            },
            "SomeType.hello": {
                resolve(source) {
                    return source.hello();
                }
            }
        }
    };
}
```