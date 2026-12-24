# enums/NonNullPluralEnumDefaults.ts

## Input

```ts title="enums/NonNullPluralEnumDefaults.ts"
// https://github.com/captbaritone/grats/issues/174

/** @gqlEnum */
type GreetingOptions = "Hello" | "Greetings" | "Sup";

/** @gqlQueryField */
export function hello(
  greeting: GreetingOptions[] = ["Greetings", "Hello"],
): string {
  return `${greeting.join(", ")} World`;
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
  hello(greeting: [GreetingOptions!]! = [Greetings, Hello]): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./NonNullPluralEnumDefaults";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum GreetingOptions {
  Greetings
  Hello
  Sup
}

type Query {
  hello(greeting: [GreetingOptions!]! = [Greetings, Hello]): String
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