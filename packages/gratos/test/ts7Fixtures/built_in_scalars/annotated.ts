// The definition of a built-in scalar is left out of the schema, with its directives.

/** @gqlDirective on SCALAR */
export function note(args: { text: string }) {}

/**
 * @gqlScalar String
 * @gqlAnnotate note(text: "Ours")
 * @gqlAnnotate specifiedBy(url: "https://example.com")
 */
export type Text = string;

/** @gqlQueryField */
export function text(): Text {
  return "";
}
