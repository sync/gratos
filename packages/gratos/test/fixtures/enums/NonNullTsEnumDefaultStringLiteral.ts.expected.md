# enums/NonNullTsEnumDefaultStringLiteral.ts

## Input

```ts title="enums/NonNullTsEnumDefaultStringLiteral.ts"
// https://github.com/captbaritone/grats/issues/174

/** @gqlEnum */
enum GreetingOptions {
  Hello = "HELLO",
  // Note that the casing between the variant name and the value is different.
  Greetings = "GREETING",
  Sup = "SUP",
}

/** @gqlQueryField */
export function hello(
  greeting: GreetingOptions = GreetingOptions.Greetings,
): string {
  return `${greeting} World`;
}
```

## Output

### SDL

```graphql
enum GreetingOptions {
  GREETING
  HELLO
  SUP
}

type Query {
  hello(greeting: GreetingOptions! = GREETING): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./NonNullTsEnumDefaultStringLiteral";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum GreetingOptions {
  GREETING
  HELLO
  SUP
}

type Query {
  hello(greeting: GreetingOptions! = GREETING): String
}
`,
        fields: {
            "Query.hello": {
                resolve(_source, args) {
                    return queryHelloResolver(args.greeting);
                }
            }
        }
    };
}
```