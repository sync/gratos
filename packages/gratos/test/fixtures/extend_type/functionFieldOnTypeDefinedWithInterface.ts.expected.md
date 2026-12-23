# extend_type/functionFieldOnTypeDefinedWithInterface.ts

## Input

```ts title="extend_type/functionFieldOnTypeDefinedWithInterface.ts"
// https://twitter.com/edvinwennerdahl/status/1748436186840904103

/** @gqlType */
interface Cat {}

/** @gqlField */
export function catSound(obj: Cat): string {
  return "meow";
}
```

## Output

### SDL

```graphql
type Cat {
  catSound: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
import { catSound as catCatSoundResolver } from "./functionFieldOnTypeDefinedWithInterface";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Cat {
  catSound: String
}
`,
        fields: {
            "Cat.catSound": {
                resolve(source) {
                    return catCatSoundResolver(source);
                }
            }
        }
    };
}
```