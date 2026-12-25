# names/enumDefaultsThatAreNotNames.invalid.ts

## Input

```ts title="names/enumDefaultsThatAreNotNames.invalid.ts"
/** @gqlEnum */
type E = "A" | "B";

/** @gqlQueryField */
export function dashed({ x = "foo-bar" }: { x?: E | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function nullish({ x = "null" }: { x?: E | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function injected({ x = "A, injected: String" }: { x?: E | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function undeclared({ x = "C" }: { x?: E | null }): string {
  return `${x}`;
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/enumDefaultsThatAreNotNames.invalid.ts:5:30 - error: Query.dashed(x:) has invalid default value: Enum "E" cannot represent non-enum value: "foo-bar".

5 export function dashed({ x = "foo-bar" }: { x?: E | null }): string {
                               ~~~~~~~~~
test/ts7Fixtures/names/enumDefaultsThatAreNotNames.invalid.ts:15:32 - error: Query.injected(x:) has invalid default value: Enum "E" cannot represent non-enum value: "A, injected: String".

15 export function injected({ x = "A, injected: String" }: { x?: E | null }): string {
                                  ~~~~~~~~~~~~~~~~~~~~~
test/ts7Fixtures/names/enumDefaultsThatAreNotNames.invalid.ts:10:31 - error: Query.nullish(x:) has invalid default value: Enum "E" cannot represent non-enum value: "null".

10 export function nullish({ x = "null" }: { x?: E | null }): string {
                                 ~~~~~~
test/ts7Fixtures/names/enumDefaultsThatAreNotNames.invalid.ts:20:34 - error: Query.undeclared(x:) has invalid default value: Value "C" does not exist in "E" enum.

20 export function undeclared({ x = "C" }: { x?: E | null }): string {
                                    ~~~
```