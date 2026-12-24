# derived_context/simpleDerivedContext.ts

## Input

```ts title="derived_context/simpleDerivedContext.ts"
/** @gqlContext */
type RootContext = {
  userName: string;
};

type DerivedContext = {
  greeting: string;
};

/** @gqlContext */
export function createDerivedContext(ctx: RootContext): DerivedContext {
  return { greeting: `Hello, ${ctx.userName}!` };
}

/** @gqlType */
type Query = unknown;

/** @gqlField */
export function greeting(_: Query, ctx: DerivedContext): string {
  return ctx.greeting;
}
```

## Output

### SDL

```graphql
type Query {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as queryGreetingResolver, createDerivedContext } from "./simpleDerivedContext";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greeting: String
}
`,
        fields: {
            "Query.greeting": {
                resolve(source, _args, context) {
                    return queryGreetingResolver(source, createDerivedContext(context));
                }
            }
        }
    };
}
```