/** @gqlEnum */
type Spaced = "a b" | "c";

/** @gqlEnum */
type Literal = "null" | "true" | "other";

/** @gqlQueryField */
export function pick(args: { spaced: Spaced; literal: Literal }): string {
  return JSON.stringify(args);
}
