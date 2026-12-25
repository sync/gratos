# names/textTheServerCannotRead.invalid.ts

## Input

```ts title="names/textTheServerCannotRead.invalid.ts"
/** @gqlType */
type T = {
  /** @gqlField */
  name: string;
};

/** @gqlQueryField */
export function t({ x = "\ud800" }: { x?: string | null }): T {
  return { name: `${x}` };
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/textTheServerCannotRead.invalid.ts:8:1 - error: Syntax Error: Invalid Unicode source character.

 8 export function t({ x = "\ud800" }: { x?: string | null }): T {
   ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
 9   return { name: `${x}` };
   ~~~~~~~~~~~~~~~~~~~~~~~~~~
10 }
   ~
```