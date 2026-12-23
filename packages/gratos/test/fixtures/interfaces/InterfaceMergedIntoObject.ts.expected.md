# interfaces/InterfaceMergedIntoObject.ts

## Input

```ts title="interfaces/InterfaceMergedIntoObject.ts"
declare const Foo: {
  prototype: Foo;
  new (): Foo;
};

/** @gqlInterface */
interface Foo {
  /** @gqlField */
  id: string;
}
```

## Output

### SDL

```graphql
interface Foo {
  id: String
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface Foo {
  id: String
}
`,
        fields: {}
    };
}
```