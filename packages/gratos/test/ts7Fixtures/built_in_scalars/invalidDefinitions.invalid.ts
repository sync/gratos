/** @gqlScalar String */
export type One = string;

/**
 * @gqlScalar String
 * @gqlAnnotate notDefined
 */
export type Two = string;

/** @gqlQueryField */
export function text(): One {
  return "";
}
