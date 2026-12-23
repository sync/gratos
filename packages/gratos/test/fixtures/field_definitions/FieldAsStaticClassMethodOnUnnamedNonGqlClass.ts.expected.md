# field_definitions/FieldAsStaticClassMethodOnUnnamedNonGqlClass.ts

## Input

```ts title="field_definitions/FieldAsStaticClassMethodOnUnnamedNonGqlClass.ts"
export default class {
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
import queryGreetResolver from "./FieldAsStaticClassMethodOnUnnamedNonGqlClass";
import type { GratosSchema } from "grats";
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