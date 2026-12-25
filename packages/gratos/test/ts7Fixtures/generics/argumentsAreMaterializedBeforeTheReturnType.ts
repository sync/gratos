// Both inputs are named `UserIdFilter`. The first one met is kept: that of the argument.

/** @gqlScalar */
export type User = string;

/** @gqlScalar */
export type UserId = string;

/** @gqlInput */
type IdFilter<T> = {
  value: T;
};

/** @gqlInput */
type Filter<T> = {
  other: T;
};

/** @gqlType */
class Page<T> {
  /** @gqlField */
  items(args: { filter?: Filter<T> | null }): T[] {
    return args.filter == null ? [] : [args.filter.other];
  }
}

/** @gqlQueryField */
export function page(args: { filter?: IdFilter<User> | null }): Page<UserId> {
  return new Page<UserId>();
}
