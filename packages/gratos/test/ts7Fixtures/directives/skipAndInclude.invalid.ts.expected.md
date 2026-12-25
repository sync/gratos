# directives/skipAndInclude.invalid.ts

## Input

```ts title="directives/skipAndInclude.invalid.ts"
/**
 * @gqlQueryField
 * @gqlAnnotate skip(if: "bad")
 * @gqlAnnotate include
 */
export function greet(): string {
  return "Hello";
}
```

## Output

### Error Report

```text
test/ts7Fixtures/directives/skipAndInclude.invalid.ts:4:4 - error: Directive "@include" may not be used on FIELD_DEFINITION.

4  * @gqlAnnotate include
     ~~~~~~~~~~~~~~~~~~~~
5  */
  ~
test/ts7Fixtures/directives/skipAndInclude.invalid.ts:3:4 - error: Directive "@skip" may not be used on FIELD_DEFINITION.

3  * @gqlAnnotate skip(if: "bad")
     ~~~~~~~~~~~~~~~~~~~~~~~~~~~~
4  * @gqlAnnotate include
  ~~~
test/ts7Fixtures/directives/skipAndInclude.invalid.ts:4:4 - error: Argument "@include(if:)" of type "Boolean!" is required, but it was not provided.

4  * @gqlAnnotate include
     ~~~~~~~~~~~~~~~~~~~~
5  */
  ~
```