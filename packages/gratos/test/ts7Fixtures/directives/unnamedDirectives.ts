/** @gqlDirective repeatable FIELD_DEFINITION */
export function withoutOn() {}

/** @gqlDirective , on FIELD_DEFINITION */
export function afterComma() {}

/**
 * @gqlDirective # A comment of GraphQL
 * on FIELD_DEFINITION
 */
export function afterComment() {}

/**
 * @gqlQueryField
 * @gqlAnnotate withoutOn
 * @gqlAnnotate withoutOn
 * @gqlAnnotate afterComma
 * @gqlAnnotate afterComment
 */
export function greet(): string {
  return "Hello";
}
