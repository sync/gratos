# derived_context/nestedAsyncDerivedContext.ts

## Input

```ts title="derived_context/nestedAsyncDerivedContext.ts"
/** @gqlContext */
type RootContext = {
  userName: string;
};

type DerivedContext1 = {
  greeting: string;
};
type DerivedContext2 = {
  greeting: string;
};

/** @gqlContext */
export async function createDerivedContext1(
  ctx: RootContext,
): Promise<DerivedContext1> {
  return { greeting: `Hello, ${ctx.userName}!` };
}

/** @gqlContext */
export async function createDerivedContext2(
  ctx: DerivedContext1,
): Promise<DerivedContext2> {
  return { greeting: `Hello, ${ctx.greeting}!` };
}

/** @gqlQueryField */
export function greeting(ctx: DerivedContext2): string {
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
import { greeting as queryGreetingResolver, createDerivedContext2, createDerivedContext1 } from "./nestedAsyncDerivedContext";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  greeting: String
}
`,
        fields: {
            "Query.greeting": {
                async resolve(_source, _args, context) {
                    return queryGreetingResolver(await createDerivedContext2(await createDerivedContext1(context)));
                }
            }
        }
    };
}
```