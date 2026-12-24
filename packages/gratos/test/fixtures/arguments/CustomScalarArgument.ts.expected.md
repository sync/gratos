# arguments/CustomScalarArgument.ts

## Input

```ts title="arguments/CustomScalarArgument.ts"
/** @gqlScalar */
export type MyString = string;

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello({ greeting }: { greeting: MyString }): string {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
scalar MyString

type SomeType {
  hello(greeting: MyString!): String
}
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyString as MyStringInternal } from "./CustomScalarArgument";
export type SchemaConfig = {
    scalars: {
        MyString: GqlScalar<MyStringInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar MyString

type SomeType {
  hello(greeting: MyString!): String
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source, args) {
                    return source.hello(args);
                }
            }
        },
        scalars: {
            MyString: config.scalars.MyString
        }
    };
}
```