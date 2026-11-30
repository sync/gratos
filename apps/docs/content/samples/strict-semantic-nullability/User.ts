/** @gqlType */
type User = {
  name: string;
};

/** @gqlField */
export function name(user: User): string {
  return user.name;
}
