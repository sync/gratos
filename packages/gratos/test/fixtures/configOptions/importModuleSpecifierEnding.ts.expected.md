# configOptions/importModuleSpecifierEnding.ts

## Input

```ts title="configOptions/importModuleSpecifierEnding.ts"
// {"importModuleSpecifierEnding": ".js"}

/** @gqlType */
export default class SomeType {
  /** @gqlField */
  hello: string;
}

/** @gqlField */
export function greeting(t: SomeType): string {
  return t.hello + " world!";
}
```

## Output

### SDL

```graphql
type SomeType {
  greeting: String
  hello: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { greeting as someTypeGreetingResolver } from "./importModuleSpecifierEnding.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type SomeType {
  greeting: String
  hello: String
}
`,
        fields: {
            "SomeType.greeting": {
                resolve(source) {
                    return someTypeGreetingResolver(source);
                }
            }
        }
    };
}
```