# default_values/DefaultArgumentObjectLiteral.ts

## Input

```ts title="default_values/DefaultArgumentObjectLiteral.ts"
import { Int } from "../../../Types";

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  someField1({
    input = { first: 10, offset: 100 },
  }: {
    input?: ConnectionInput | null;
  }): string {
    return "hello";
  }
}

/** @gqlInput */
type ConnectionInput = {
  first: Int;
  offset: Int;
};
```

## Output

### SDL

```graphql
input ConnectionInput {
  first: Int!
  offset: Int!
}

type SomeType {
  someField1(input: ConnectionInput = { first: 10, offset: 100 }): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input ConnectionInput {
  first: Int!
  offset: Int!
}

type SomeType {
  someField1(input: ConnectionInput = { first: 10, offset: 100 }): String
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