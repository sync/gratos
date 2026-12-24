# arguments/GqlTypeUsedAsPositionalArg.ts

## Input

```ts title="arguments/GqlTypeUsedAsPositionalArg.ts"
/** @gqlInput */
type Greeting = {
  name: string;
  salutation: string;
};

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(greeting: Greeting): string {
    return `${greeting.salutation} ${greeting.name}!`;
  }
}
```

## Output

### SDL

```graphql
input Greeting {
  name: String!
  salutation: String!
}

type SomeType {
  hello(greeting: Greeting!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input Greeting {
  name: String!
  salutation: String!
}

type SomeType {
  hello(greeting: Greeting!): String
}
`,
        fields: {
            "SomeType.hello": {
                resolve(source, args) {
                    return source.hello(args.greeting);
                }
            }
        }
    };
}
```