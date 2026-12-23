# resolver_context/ClassMethodWithContextValueExported.ts

## Input

```ts title="resolver_context/ClassMethodWithContextValueExported.ts"
/** @gqlContext */
export type GratsContext = {
  greeting: string;
};

/** @gqlType */
export class SomeType {
  /** @gqlField */
  greeting(ctx: GratsContext): string {
    return ctx.greeting;
  }
}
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