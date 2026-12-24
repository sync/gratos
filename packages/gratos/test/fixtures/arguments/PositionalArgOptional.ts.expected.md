# arguments/PositionalArgOptional.ts

## Input

```ts title="arguments/PositionalArgOptional.ts"
/** @gqlInput */
type Greeting = {
  name: string;
  salutation: string;
};

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(greeting?: string | null): string {
    return `${greeting ?? "Hello"} World`;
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
  hello(greeting: String): String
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
  hello(greeting: String): String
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