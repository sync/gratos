# input_types/InputTypeInterface.ts

## Input

```ts title="input_types/InputTypeInterface.ts"
/** @gqlInput */
interface MyInputType {
  someField: string;
}

/** @gqlType */
class User {
  /** @gqlField */
  myField(args: { input: MyInputType }): string {
    return args.input.someField;
  }
}
```

## Output

### SDL

```graphql
input MyInputType {
  someField: String!
}

type User {
  myField(input: MyInputType!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input MyInputType {
  someField: String!
}

type User {
  myField(input: MyInputType!): String
}
`,
        fields: {
            "User.myField": {
                resolve(source, args) {
                    return source.myField(args);
                }
            }
        }
    };
}
```