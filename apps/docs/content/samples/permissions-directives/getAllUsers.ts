/**
 * @gqlQueryField
 * @gqlAnnotate assert(is: ADMIN)
 */
export function getAllUsers(): User[] {
  return db.queryAllUsers();
}

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

declare const db: { queryAllUsers(): User[] };
