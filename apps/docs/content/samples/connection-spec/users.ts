import type { Int } from "gratos";

/** @gqlQueryField */
export function users(args: {
  first?: Int | null;
  after?: string | null;
  last?: Int | null;
  before?: string | null;
}): Connection<User> {
  const users = [{ name: "John" }];
  return connectionFromArray(users, args);
}

/** --- Reusable Connection Types --- */

/** @gqlType */
export type Connection<T> = {
  /** @gqlField */
  edges: Edge<T>[];
  /**
   * @gqlField
   * @killsParentOnException
   */
  pageInfo: PageInfo;
};

/** @gqlType */
export type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlType */
export type PageInfo = {
  /** @gqlField */
  startCursor: string | null;
  /** @gqlField */
  endCursor: string | null;
  /**
   * @gqlField
   * @killsParentOnException
   */
  hasNextPage: boolean;
  /**
   * @gqlField
   * @killsParentOnException
   */
  hasPreviousPage: boolean;
};

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

// A minimal version of `connectionFromArray` from the module `graphql-relay`, whose
// cursors are opaque strings: here, each item's index.
function connectionFromArray<T>(
  data: ReadonlyArray<T>,
  args: {
    first?: Int | null;
    after?: string | null;
    last?: Int | null;
    before?: string | null;
  },
): Connection<T> {
  const lower = args.after == null ? 0 : Number(args.after) + 1;
  const upper = args.before == null ? data.length : Math.min(Number(args.before), data.length);
  let start = lower;
  let end = upper;
  if (args.first != null) {
    end = Math.min(end, start + args.first);
  }
  if (args.last != null) {
    start = Math.max(start, end - args.last);
  }
  const edges = data.slice(start, end).map((node, index) => ({
    node,
    cursor: String(start + index),
  }));
  return {
    edges,
    pageInfo: {
      startCursor: edges[0]?.cursor ?? null,
      endCursor: edges.at(-1)?.cursor ?? null,
      hasNextPage: end < upper,
      hasPreviousPage: start > lower,
    },
  };
}
