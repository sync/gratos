# resolver_context/ContextValueBeforeArgs.ts

## Input

```ts title="resolver_context/ContextValueBeforeArgs.ts"
/** @gqlType */
export class SomeType {
  /** @gqlField */
  greeting(ctx: SomeOtherType, args: { fallbackGreeting: string }): string {
    return ctx.greeting ?? args.fallbackGreeting;
  }
}

/** @gqlContext */
type SomeOtherType = { greeting?: string };
```

## Output

### SDL

```graphql
type SomeType {
  greeting(fallbackGreeting: String!): String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting(fallbackGreeting: String!): String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source, args, context) {
                    return source.greeting(context, args);
                }
            }
        }
    };
}
```