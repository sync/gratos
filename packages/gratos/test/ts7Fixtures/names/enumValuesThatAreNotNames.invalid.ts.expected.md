# names/enumValuesThatAreNotNames.invalid.ts

## Input

```ts title="names/enumValuesThatAreNotNames.invalid.ts"
/** @gqlEnum */
type Spaced = "a b" | "c";

/** @gqlEnum */
type Literal = "null" | "true" | "other";

/** @gqlQueryField */
export function pick(args: { spaced: Spaced; literal: Literal }): string {
  return JSON.stringify(args);
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/enumValuesThatAreNotNames.invalid.ts:5:16 - error: Enum values cannot be named: null

5 type Literal = "null" | "true" | "other";
                 ~~~~~~
test/ts7Fixtures/names/enumValuesThatAreNotNames.invalid.ts:5:25 - error: Enum values cannot be named: true

5 type Literal = "null" | "true" | "other";
                          ~~~~~~
test/ts7Fixtures/names/enumValuesThatAreNotNames.invalid.ts:2:15 - error: Names must only contain [_a-zA-Z0-9] but "a b" does not.

2 type Spaced = "a b" | "c";
                ~~~~~
```