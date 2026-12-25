# names/enumMemberThatIsNotAName.invalid.ts

## Input

```ts title="names/enumMemberThatIsNotAName.invalid.ts"
/** @gqlEnum */
export enum Declared {
  FALSE = "false",
  OTHER = "other",
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/enumMemberThatIsNotAName.invalid.ts:3:11 - error: Enum values cannot be named: false

3   FALSE = "false",
            ~~~~~~~
```