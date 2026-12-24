# resolver_context/FunctionWithContextValue.ts

## Input

```ts title="resolver_context/FunctionWithContextValue.ts"
/** @gqlContext */
type GratsContext = {
  greeting: string;
};

/** @gqlType */
export class User {}

/** @gqlField */
export function greeting(_: User, ctx: GratsContext): string {
  return ctx.greeting;
}
```

## Output

### SDL

```graphql
type User {
  greeting: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as userGreetingResolver } from "./FunctionWithContextValue";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type User {
  greeting: String
}
`,
        fields: {
            "User.greeting": {
                resolve(source, _args, context) {
                    return userGreetingResolver(source, context);
                }
            }
        }
    };
}
```