# directives/directiveArgumentNameIsStringLiteralWithDefault.ts

## Input

```ts title="directives/directiveArgumentNameIsStringLiteralWithDefault.ts"
// https://github.com/captbaritone/grats/issues/166#issuecomment-2753130827

/**
 * @gqlDirective on FRAGMENT_SPREAD | INLINE_FRAGMENT
 */
function defer({
  label,
  if: _ = true, // anonymous alias
}: {
  label: string;
  if?: boolean | null;
}): void {}
```

## Output

### SDL

```graphql
directive @defer(label: String!, if: Boolean = true) on FRAGMENT_SPREAD | INLINE_FRAGMENT
```

### TypeScript

```ts
import type { GratosSchema } from "grats";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `directive @defer(label: String!, if: Boolean = true) on FRAGMENT_SPREAD | INLINE_FRAGMENT
`,
        fields: {}
    };
}
```