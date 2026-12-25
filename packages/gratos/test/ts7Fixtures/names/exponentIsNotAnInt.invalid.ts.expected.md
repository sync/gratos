# names/exponentIsNotAnInt.invalid.ts

## Input

```ts title="names/exponentIsNotAnInt.invalid.ts"
import type { Float, Int } from "../../../src/compiler/Types.ts";

/** @gqlQueryField */
export function small({ x = 1e-7 }: { x?: Int | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function asFloat({ x = 1e-7 }: { x?: Float | null }): string {
  return `${x}`;
}
```

## Output

### Error Report

```text
test/ts7Fixtures/names/exponentIsNotAnInt.invalid.ts:4:29 - error: Query.small(x:) has invalid default value: Int cannot represent non-integer value: 1e-7

4 export function small({ x = 1e-7 }: { x?: Int | null }): string {
                              ~~~~
```