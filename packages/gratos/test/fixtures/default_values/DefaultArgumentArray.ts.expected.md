# default_values/DefaultArgumentArray.ts

## Input

```ts title="default_values/DefaultArgumentArray.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  someField1({
    inputs = ["hello", "there"],
  }: {
    inputs?: string[] | null;
  }): string {
    if (inputs === null) {
      return "got null";
    }
    return inputs.join("|");
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  someField1(inputs: [String!] = ["hello", "there"]): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  someField1(inputs: [String!] = ["hello", "there"]): String
}
`,
        fields: {
            "SomeType.someField1": {
                resolve(source, args) {
                    return source.someField1(args);
                }
            }
        }
    };
}
```