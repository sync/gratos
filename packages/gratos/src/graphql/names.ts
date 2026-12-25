// What the GraphQL grammar takes as a name. The compiler's names come from TypeScript, where an
// identifier or a string literal may hold any text.

/** Why `name` is not a GraphQL name, worded as graphql-js does. */
export const nameProblem = (name: string): string | undefined => {
  if (name === "") {
    return "Expected name to be a non-empty string.";
  }
  if (!/^\w*$/.test(name.slice(1))) {
    return `Names must only contain [_a-zA-Z0-9] but "${name}" does not.`;
  }
  if (!/^[_a-zA-Z]/.test(name)) {
    return `Names must start with [_a-zA-Z] but "${name}" does not.`;
  }
  return undefined;
};

/** Why `name` is not one an enum value can have: these three are other literals. */
export const enumValueNameProblem = (name: string): string | undefined =>
  name === "true" || name === "false" || name === "null"
    ? `Enum values cannot be named: ${name}`
    : nameProblem(name);
