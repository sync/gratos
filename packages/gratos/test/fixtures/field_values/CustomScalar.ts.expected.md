# field_values/CustomScalar.ts

## Input

```ts title="field_values/CustomScalar.ts"
/** @gqlScalar */
export type MyString = string;

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(): MyString {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
scalar MyString

type SomeType {
  hello: MyString
}
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { MyString as MyStringInternal } from "./CustomScalar";
export type SchemaConfig = {
    scalars: {
        MyString: GqlScalar<MyStringInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar MyString

type SomeType {
  hello: MyString
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source) {
                    return source.hello();
                }
            }
        },
        scalars: {
            MyString: config.scalars.MyString
        }
    };
}
```