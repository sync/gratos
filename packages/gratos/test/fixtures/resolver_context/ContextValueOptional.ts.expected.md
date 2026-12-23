# resolver_context/ContextValueOptional.ts

## Input

```ts title="resolver_context/ContextValueOptional.ts"
/** @gqlType */
export class SomeType {
  /** @gqlField */
  greeting(ctx?: SomeOtherType): string {
    // This is fine since Grats will always pass ctx. It's fine for
    // the resolver to _also_ work _without_ ctx, as long as it's
    // safe for Grats to pass ctx.
    return ctx?.greeting ?? "Hello, World!";
  }
}

/** @gqlContext */
type SomeOtherType = { greeting: string };
```

## Output

### SDL

```graphql
type SomeType {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting: String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source, _args, context) {
                    return source.greeting(context);
                }
            }
        }
    };
}
```