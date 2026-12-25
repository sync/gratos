# built_in_scalars/unknownDirective.invalid.ts

## Input

```ts title="built_in_scalars/unknownDirective.invalid.ts"
/**
 * @gqlScalar String
 * @gqlAnnotate notDefined
 */
export type Text = string;

/** @gqlQueryField */
export function text(): Text {
  return "";
}
```

## Output

### Error Report

```text
test/ts7Fixtures/built_in_scalars/unknownDirective.invalid.ts:3:4 - error: Unknown directive "@notDefined".

3  * @gqlAnnotate notDefined
     ~~~~~~~~~~~~~~~~~~~~~~~
4  */
  ~
```