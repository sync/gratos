# resolver_context/MultipleClassMethodsReferencingContextValue.ts

## Input

```ts title="resolver_context/MultipleClassMethodsReferencingContextValue.ts"
/** @gqlContext */
type GratsContext = {
  greeting: string;
};

/** @gqlType */
export class SomeType {
  /** @gqlField */
  greeting(ctx: GratsContext): string {
    return ctx.greeting;
  }

  /** @gqlField */
  alsoGreeting(ctx: GratsContext): string {
    return ctx.greeting;
  }
}
```

## Output

### SDL

```graphql
type SomeType {
  alsoGreeting: String
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  alsoGreeting: String
  greeting: String
}
`,
        fields: {
            "SomeType.alsoGreeting": {
                resolve(source, _args, context) {
                    return source.alsoGreeting(context);
                }
            },
            "SomeType.greeting": {
                resolve(source, _args, context) {
                    return source.greeting(context);
                }
            }
        }
    };
}
```