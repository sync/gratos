# field_definitions/FieldAsStaticClassMethodOnNonGqlClass.ts

## Input

```ts title="field_definitions/FieldAsStaticClassMethodOnNonGqlClass.ts"
export class SomeClass {
  /** @gqlField */
  static greet(_: Query): string {
    return "Hello, world!";
  }
}

/** @gqlType */
type Query = unknown;
```

## Output

### SDL

```graphql
type Query {
  greet: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { SomeClass as queryGreetResolver } from "./FieldAsStaticClassMethodOnNonGqlClass";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greet: String
}
`,
        fields: {
            "Query.greet": {
                resolve(source) {
                    return queryGreetResolver.greet(source);
                }
            }
        }
    };
}
```