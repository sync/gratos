/** @gqlScalar Int */
export type One = number;

/** @gqlScalar Int */
export type Two = number;

/** @gqlQueryField */
export function count(): One {
  return 1;
}
