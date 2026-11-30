/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

/** @gqlField */
export function name(_: User) {
  return "John";
}
