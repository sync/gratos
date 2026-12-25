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
