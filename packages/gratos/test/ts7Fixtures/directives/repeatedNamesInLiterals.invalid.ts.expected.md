# directives/repeatedNamesInLiterals.invalid.ts

## Input

```ts title="directives/repeatedNamesInLiterals.invalid.ts"
/** @gqlScalar */
export type JSON = unknown;

/** @gqlDirective on FIELD_DEFINITION */
export function meta(args: { x: JSON }) {}

/**
 * @gqlQueryField
 * @gqlAnnotate meta(x: [{ a: 1, b: { c: 1, c: 2 }, a: 2 }])
 */
export function inDirective(): string {
  return "";
}

/** @gqlQueryField */
export function inDefault({ x = { a: 1, a: 2 } }: { x?: JSON }): string {
  return `${x}`;
}

/**
 * @gqlQueryField
 * @gqlAnnotate meta(x: 1, x: 2)
 */
export function argument(): string {
  return "";
}
```

## Output

### Error Report

```text
test/ts7Fixtures/directives/repeatedNamesInLiterals.invalid.ts:22:4 - error: There can be only one argument named "x".

22  * @gqlAnnotate meta(x: 1, x: 2)
      ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
23  */
   ~
test/ts7Fixtures/directives/repeatedNamesInLiterals.invalid.ts:16:35 - error: There can be only one input field named "a".

16 export function inDefault({ x = { a: 1, a: 2 } }: { x?: JSON }): string {
                                     ~

  test/ts7Fixtures/directives/repeatedNamesInLiterals.invalid.ts:16:41
    16 export function inDefault({ x = { a: 1, a: 2 } }: { x?: JSON }): string {
                                               ~
    Related location
test/ts7Fixtures/directives/repeatedNamesInLiterals.invalid.ts:9:4 - error: There can be only one input field named "a".

 9  * @gqlAnnotate meta(x: [{ a: 1, b: { c: 1, c: 2 }, a: 2 }])
      ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
10  */
   ~
test/ts7Fixtures/directives/repeatedNamesInLiterals.invalid.ts:9:4 - error: There can be only one input field named "c".

 9  * @gqlAnnotate meta(x: [{ a: 1, b: { c: 1, c: 2 }, a: 2 }])
      ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
10  */
   ~
```