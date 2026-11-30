const DB: any = {};

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

/** @gqlMutationField */
export function deleteUser(id: string): boolean {
  return DB.deleteUser(id);
}
