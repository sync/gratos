# wrappers/UserNamedEffect.ts

## Input

```ts title="wrappers/UserNamedEffect.ts"
// A user type named `Effect` stays a normal GraphQL type: only `Effect.Effect` is a wrapper.

/** @gqlType */
export class Effect {
  /** @gqlField */
  name: string;
}

/** @gqlQueryField */
export function effect(): Effect {
  return new Effect();
}
```

## Output

### SDL

```graphql
type Effect {
  name: String
}

type Query {
  effect: Effect
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { effect as queryEffectResolver } from "./UserNamedEffect";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Effect {
  name: String
}

type Query {
  effect: Effect
}
`,
        fields: {
            "Query.effect": {
                resolve() {
                    return queryEffectResolver();
                }
            }
        }
    };
}
```