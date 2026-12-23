# enums/NonNullEnumDefaultInInputObject.ts

## Input

```ts title="enums/NonNullEnumDefaultInInputObject.ts"
// https://github.com/captbaritone/grats/issues/174

/** @gqlEnum */
type GreetingOptions = "Hello" | "Greetings" | "Sup";

/** @gqlInput */
type GreetingInput = {
  greeting: GreetingOptions;
};

/** @gqlQueryField */
export function hello(
  input: GreetingInput = { greeting: "Greetings" },
): string {
  return `${input.greeting} World`;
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

input GreetingInput {
  greeting: GreetingOptions!
}

type Query {
  hello(input: GreetingInput! = { greeting: Greetings }): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./NonNullEnumDefaultInInputObject";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum GreetingOptions {
  Greetings
  Hello
  Sup
}

input GreetingInput {
  greeting: GreetingOptions!
}

type Query {
  hello(input: GreetingInput! = { greeting: Greetings }): String
}
`,
        fields: {
            "Query.hello": {
                resolve(_source, args) {
                    return queryHelloResolver(args.input);
                }
            }
        }
    };
}
```