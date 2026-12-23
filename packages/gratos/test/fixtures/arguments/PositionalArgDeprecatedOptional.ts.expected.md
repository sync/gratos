# arguments/PositionalArgDeprecatedOptional.ts

## Input

```ts title="arguments/PositionalArgDeprecatedOptional.ts"
/** @gqlInput */
type Greeting = {
  name: string;
  salutation: string;
};

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello(
    /** @deprecated Unused! */
    greeting?: Greeting | null,
  ): string {
    return `Hullo`;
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
  hello(greeting: Greeting @deprecated(reason: "Unused!")): String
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
  hello(greeting: Greeting @deprecated(reason: "Unused!")): String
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