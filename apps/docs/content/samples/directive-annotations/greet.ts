/** @gqlDirective on FIELD_DEFINITION */
function myDirective() {
  // ...
}
/**
 * @gqlQueryField
 * @gqlAnnotate myDirective
 */
export function greet(): string {
  return "Hello";
}
