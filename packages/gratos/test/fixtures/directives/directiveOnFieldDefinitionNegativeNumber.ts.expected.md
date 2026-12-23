# directives/directiveOnFieldDefinitionNegativeNumber.ts

## Input

```ts title="directives/directiveOnFieldDefinitionNegativeNumber.ts"
import { Int } from "../../../Types";

/**
 * @gqlDirective range on FIELD_DEFINITION
 */
export function range(args: { min: Int }) {}

/**
 * @gqlQueryField
 * @gqlAnnotate range(min: -10)
 */
export function temperature(): Int {
  return -5;
}
```

## Output

### SDL

```graphql
directive @range(min: Int!) on FIELD_DEFINITION

type Query {
  temperature: Int @range(min: -10)
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { temperature as queryTemperatureResolver } from "./directiveOnFieldDefinitionNegativeNumber";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `directive @range(min: Int!) on FIELD_DEFINITION

type Query {
  temperature: Int @range(min: -10)
}
`,
        fields: {
            "Query.temperature": {
                resolve() {
                    return queryTemperatureResolver();
                }
            }
        },
        directives: {
            "Query.temperature": [{
                    name: "range",
                    args: {
                        min: -10
                    }
                }]
        }
    };
}
```