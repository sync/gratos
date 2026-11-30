class DB {
  selectUser(): { name: string } {
    return { name: "Alice" };
  }
}

/** @gqlContext */
type Ctx = {};

// A derived context resolver cached using a WeakMap to ensure the value is
// computed at most once per request.

const DB_CACHE = new WeakMap<Ctx, DB>();

/** @gqlContext */
export function getDb(ctx: Ctx): DB {
  if (!DB_CACHE.has(ctx)) {
    DB_CACHE.set(ctx, new DB());
  }
  return DB_CACHE.get(ctx)!;
}

/**
 * @gqlQueryField */
export function me(db: DB): string {
  return db.selectUser().name;
}
