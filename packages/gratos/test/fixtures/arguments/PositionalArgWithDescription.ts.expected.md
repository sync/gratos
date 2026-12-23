# arguments/PositionalArgWithDescription.ts

## Input

```ts title="arguments/PositionalArgWithDescription.ts"
/** @gqlInput */
type Greeting = {
  name: string;
  salutation: string;
};

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(
    /** How to greet the user */
    greeting: Greeting,
  ): string {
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
  hello(
    """How to greet the user"""
    greeting: Greeting!
  ): String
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
  hello(
    """How to greet the user"""
    greeting: Greeting!
  ): String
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