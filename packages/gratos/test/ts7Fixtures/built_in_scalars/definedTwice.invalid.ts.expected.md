# built_in_scalars/definedTwice.invalid.ts

## Input

```ts title="built_in_scalars/definedTwice.invalid.ts"
/** @gqlScalar Int */
export type One = number;

/** @gqlScalar Int */
export type Two = number;

/** @gqlQueryField */
export function count(): One {
  return 1;
}
```

## Output

### Error Report

```text
test/ts7Fixtures/built_in_scalars/definedTwice.invalid.ts:1:5 - error: There can be only one type named "Int".

1 /** @gqlScalar Int */
      ~~~~~~~~~~~~~~~

  test/ts7Fixtures/built_in_scalars/definedTwice.invalid.ts:4:5
    4 /** @gqlScalar Int */
          ~~~~~~~~~~~~~~~
    Related location
test/ts7Fixtures/built_in_scalars/definedTwice.invalid.ts:1:5 - error: There can be only one type named "Int".

1 /** @gqlScalar Int */
      ~~~~~~~~~~~~~~~

  src/compiler/Types.ts:4:13
    4 export type Int = number;
                  ~~~
    Related location
```