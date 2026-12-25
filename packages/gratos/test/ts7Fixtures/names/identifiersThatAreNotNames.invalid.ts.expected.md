# names/identifiersThatAreNotNames.invalid.ts

## Input

```ts title="names/identifiersThatAreNotNames.invalid.ts"
/** @gqlType */
type $User = {
  /** @gqlField */
  café: string;
};

/** @gqlQueryField */
export function user(args: { größe: string }): $User {
  return { café: args.größe };
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/identifiersThatAreNotNames.invalid.ts:2:6 - error: Names must start with [_a-zA-Z] but "$User" does not.

2 type $User = {
       ~~~~~
test/ts7Fixtures/names/identifiersThatAreNotNames.invalid.ts:4:3 - error: Names must only contain [_a-zA-Z0-9] but "café" does not.

4   café: string;
    ~~~~
test/ts7Fixtures/names/identifiersThatAreNotNames.invalid.ts:8:30 - error: Names must only contain [_a-zA-Z0-9] but "größe" does not.

8 export function user(args: { größe: string }): $User {
                               ~~~~~
test/ts7Fixtures/names/identifiersThatAreNotNames.invalid.ts:8:48 - error: Names must start with [_a-zA-Z] but "$User" does not.

8 export function user(args: { größe: string }): $User {
                                                 ~~~~~
```