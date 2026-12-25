/** @gqlDirective constructor on FIELD_DEFINITION */
export function directive() {}

/** @gqlDirective deprecated on FIELD_DEFINITION */
export function deprecated() {}

/**
 * @gqlQueryField
 * @gqlAnnotate constructor(x: 3)
 * @gqlAnnotate deprecated(reason: "Of the app's own directive")
 */
export function greet(): string {
  return "Hello";
}
