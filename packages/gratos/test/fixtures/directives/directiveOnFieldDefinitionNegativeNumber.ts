import { Int } from "../../../Types";

/**
 * @gqlDirective range on FIELD_DEFINITION
 */
export function range(args: { min: Int }) {}

/**
 * @gqlQueryField
 * @gqlAnnotate range(min: -10)
 */
export function temperature(): Int {
  return -5;
}
