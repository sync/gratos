# arguments/NullableArguments.ts

## Input

```ts title="arguments/NullableArguments.ts"
/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello1({ greeting }: { greeting?: string | null }): string {
    return "Hello world!";
  }
  /** @gqlField */
  hello2({
    greeting,
  }: {
    greeting?: string | undefined | void | undefined;
  }): string {
    return "Hello world!";
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  hello1(greeting: String): String
  hello2(greeting: String): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  hello1(greeting: String): String
  hello2(greeting: String): String
}
`,
        fields: {
            "SomeType.hello1": {
                resolve(source, args) {
                    return source.hello1(args);
                }
            },
            "SomeType.hello2": {
                resolve(source, args) {
                    return source.hello2(args);
                }
            }
        }
    };
}
```