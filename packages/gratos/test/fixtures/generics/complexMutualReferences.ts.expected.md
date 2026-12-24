# generics/complexMutualReferences.ts

## Input

```ts title="generics/complexMutualReferences.ts"
/** @gqlType */
type Foo<T> = {
  /** @gqlField */
  someField: Bar<T>;
  /** @gqlField */
  baz: Baz;
};

/** @gqlType */
type Bar<T> = {
  /** @gqlField */
  anotherField: Foo<T>;
};

/** @gqlType */
type Baz = {
  /** @gqlField */
  bazField: Bar<Baz>;
};
```

## Output

### SDL

```graphql
type Baz {
  bazField: BazBar
}

type BazBar {
  anotherField: BazFoo
}

type BazFoo {
  baz: Baz
  someField: BazBar
}
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Baz {
  bazField: BazBar
}

type BazBar {
  anotherField: BazFoo
}

type BazFoo {
  baz: Baz
  someField: BazBar
}
`,
        fields: {}
    };
}
```