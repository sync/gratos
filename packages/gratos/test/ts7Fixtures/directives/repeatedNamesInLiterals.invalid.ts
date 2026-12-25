/** @gqlScalar */
export type JSON = unknown;

/** @gqlDirective on FIELD_DEFINITION */
export function meta(args: { x: JSON }) {}

/**
 * @gqlQueryField
 * @gqlAnnotate meta(x: [{ a: 1, b: { c: 1, c: 2 }, a: 2 }])
 */
export function inDirective(): string {
  return "";
}

/** @gqlQueryField */
export function inDefault({ x = { a: 1, a: 2 } }: { x?: JSON }): string {
  return `${x}`;
}

/**
 * @gqlQueryField
 * @gqlAnnotate meta(x: 1, x: 2)
 */
export function argument(): string {
  return "";
}
