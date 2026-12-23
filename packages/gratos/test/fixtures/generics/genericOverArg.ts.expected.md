# generics/genericOverArg.ts

## Input

```ts title="generics/genericOverArg.ts"
/** @gqlType */
export class SomeClass<T> {
  /** @gqlField */
  someField(args: { someArg?: T | null }): string {
    return "someField";
  }
}

/** @gqlInput */
type SomeInput = {
  someField: string;
};

/** @gqlType */
type Query = unknown;

/** @gqlField */
export function someField(_: Query): SomeClass<SomeInput> {
  return new SomeClass();
}
```

## Output

### SDL

```graphql
input SomeInput {
  someField: String!
}

type Query {
  someField: SomeInputSomeClass
}

type SomeInputSomeClass {
  someField(someArg: SomeInput): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { someField as querySomeFieldResolver } from "./genericOverArg";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input SomeInput {
  someField: String!
}

type Query {
  someField: SomeInputSomeClass
}

type SomeInputSomeClass {
  someField(someArg: SomeInput): String
}
`,
        fields: {
            "Query.someField": {
                resolve(source) {
                    return querySomeFieldResolver(source);
                }
            },
            "SomeInputSomeClass.someField": {
                resolve(source, args) {
                    return source.someField(args);
                }
            }
        }
    };
}
```