# generics/genericInputType.ts

## Input

```ts title="generics/genericInputType.ts"
/** @gqlInput */
type SomeInput<T> = {
  someField: T;
};

/** @gqlInput */
type AnotherInput = {
  anotherField: string;
};

/** @gqlType */
class SomeClass {
  /** @gqlField */
  someField(args: { someArg: SomeInput<AnotherInput> }): string {
    return args.someArg.someField.anotherField;
  }
}
```

## Output

### SDL

```graphql
input AnotherInput {
  anotherField: String!
}

input AnotherInputSomeInput {
  someField: AnotherInput!
}

type SomeClass {
  someField(someArg: AnotherInputSomeInput!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input AnotherInput {
  anotherField: String!
}

input AnotherInputSomeInput {
  someField: AnotherInput!
}

type SomeClass {
  someField(someArg: AnotherInputSomeInput!): String
}
`,
        fields: {
            "SomeClass.someField": {
                resolve(source, args) {
                    return source.someField(args);
                }
            }
        }
    };
}
```