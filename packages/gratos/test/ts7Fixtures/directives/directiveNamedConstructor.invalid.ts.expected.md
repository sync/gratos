# directives/directiveNamedConstructor.invalid.ts

## Input

```ts title="directives/directiveNamedConstructor.invalid.ts"
/** @gqlDirective constructor on FIELD_DEFINITION */
export function directive() {}

/** @gqlDirective deprecated on FIELD_DEFINITION */
export function deprecated() {}

/**
 * @gqlQueryField
 * @gqlAnnotate constructor(x: 3)
 * @gqlAnnotate deprecated(reason: "Of the app's own directive")
 */
export function greet(): string {
  return "Hello";
}
```

## Output

### Error Report

```text
test/ts7Fixtures/directives/directiveNamedConstructor.invalid.ts:9:4 - error: Unknown argument "x" on directive "@constructor".

 9  * @gqlAnnotate constructor(x: 3)
      ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
10  * @gqlAnnotate deprecated(reason: "Of the app's own directive")
   ~~~
test/ts7Fixtures/directives/directiveNamedConstructor.invalid.ts:10:4 - error: Unknown argument "reason" on directive "@deprecated".

10  * @gqlAnnotate deprecated(reason: "Of the app's own directive")
      ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
11  */
   ~
```