/** @gqlContext */
type GQLCtx = {
  req: Request;
  userID: string;
  db: Database;
};

/** @gqlQueryField */
export function me(ctx: GQLCtx): User {
  return ctx.db.users.getById(ctx.userID);
}

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

type Database = {
  users: { getById(id: string): User };
};
