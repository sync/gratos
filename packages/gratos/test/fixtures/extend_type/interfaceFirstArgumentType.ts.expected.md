# extend_type/interfaceFirstArgumentType.ts

## Input

```ts title="extend_type/interfaceFirstArgumentType.ts"
/** @gqlType */
class SomeType {
  /** @gqlField */
  foo: string;
}

/** @gqlInterface */
interface IFoo {
  /** @gqlField */
  bar: string;
}

/** @gqlField */
export function greeting(iFoo: IFoo): string {
  return "Hello world!";
}
```

## Output

### SDL

```graphql
interface IFoo {
  bar: String
  greeting: String
}

type SomeType {
  foo: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface IFoo {
  bar: String
  greeting: String
}

type SomeType {
  foo: String
}
`,
        fields: {}
    };
}
```