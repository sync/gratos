# enums/NonNullEnumDefault.ts

## Input

```ts title="enums/NonNullEnumDefault.ts"
// https://github.com/captbaritone/grats/issues/174

/** @gqlEnum */
type GreetingOptions = "Hello" | "Greetings" | "Sup";

/** @gqlQueryField */
export function hello(greeting: GreetingOptions = "Greetings"): string {
  return `${greeting} World`;
}
```

## Output

### SDL

```graphql
enum GreetingOptions {
  Greetings
  Hello
  Sup
}

type Query {
  hello(greeting: GreetingOptions! = Greetings): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./NonNullEnumDefault";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum GreetingOptions {
  Greetings
  Hello
  Sup
}

type Query {
  hello(greeting: GreetingOptions! = Greetings): String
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