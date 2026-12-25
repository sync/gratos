# built_in_scalars/invalidDefinitions.invalid.ts

## Input

```ts title="built_in_scalars/invalidDefinitions.invalid.ts"
/** @gqlScalar String */
export type One = string;

/**
 * @gqlScalar String
 * @gqlAnnotate notDefined
 */
export type Two = string;

/** @gqlQueryField */
export function text(): One {
  return "";
}
```

## Output

### Error Report

```text
test/ts7Fixtures/built_in_scalars/invalidDefinitions.invalid.ts:1:5 - error: There can be only one type named "String".

1 /** @gqlScalar String */
      ~~~~~~~~~~~~~~~~~~

  test/ts7Fixtures/built_in_scalars/invalidDefinitions.invalid.ts:5:4
    5  * @gqlScalar String
         ~~~~~~~~~~~~~~~~~
    6  * @gqlAnnotate notDefined
      ~~~
    Related location
test/ts7Fixtures/built_in_scalars/invalidDefinitions.invalid.ts:6:4 - error: Unknown directive "@notDefined".

6  * @gqlAnnotate notDefined
     ~~~~~~~~~~~~~~~~~~~~~~~
7  */
  ~
```