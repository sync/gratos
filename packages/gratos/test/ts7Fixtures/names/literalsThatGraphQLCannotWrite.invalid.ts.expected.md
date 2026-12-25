# names/literalsThatGraphQLCannotWrite.invalid.ts

## Input

```ts title="names/literalsThatGraphQLCannotWrite.invalid.ts"
/** @gqlEnum */
type E = "Infinity" | "A";

/** @gqlQueryField */
export function text({ x = "\ud800" }: { x?: string | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function number({ x = 1e400 }: { x?: E | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function valid(): string {
  return "";
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/literalsThatGraphQLCannotWrite.invalid.ts:10:30 - error: This number is too large.

10 export function number({ x = 1e400 }: { x?: E | null }): string {
                                ~~~~~
test/ts7Fixtures/names/literalsThatGraphQLCannotWrite.invalid.ts:5:28 - error: GraphQL cannot represent this text: it contains half of a surrogate pair.

5 export function text({ x = "\ud800" }: { x?: string | null }): string {
                             ~~~~~~~~
```