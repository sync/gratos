// Relay's connection spec, written by hand in Gratos: a generic Connection<T> and Edge<T>, which
// Gratos materializes once per node type (Connection<Page> is PageConnection), and the one
// function every list field pages through. A cursor is the item's offset in the list, so it is
// stable as long as the list is: the content index only changes with a deploy. A page holds at
// most MAX_PAGE_SIZE items, on every route (docs/plan.html D7): `first` above it, or no `first`,
// gets that many.
import type { Int } from "gratos";
import { Effect } from "effect";

import { InvalidPage } from "../services/errors.ts";

/**
 * A page of a list, in the shape of Relay's connection spec. It holds at most 50 items: `first`
 * above 50, or no `first`, gets 50.
 * @gqlType
 */
export type Connection<T> = {
  /** @gqlField */
  readonly edges: ReadonlyArray<Edge<T>>;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly pageInfo: PageInfo;
};

/** One item of a connection, and where it is. @gqlType */
export type Edge<T> = {
  /** @gqlField */
  readonly node: T;
  /** Pass it as `after` to get the items after this one. @gqlField */
  readonly cursor: string;
};

/** Where a connection's page sits in its list. @gqlType */
export type PageInfo = {
  /** @gqlField */
  readonly startCursor: string | null;
  /** @gqlField */
  readonly endCursor: string | null;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly hasNextPage: boolean;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly hasPreviousPage: boolean;
};

/** The most items a page holds: a larger `first` is clamped to it. */
export const MAX_PAGE_SIZE = 50;

const PREFIX = "offset:";

const cursorOf = (offset: number): string =>
  Buffer.from(`${PREFIX}${offset}`, "utf8").toString("base64url");

/** The offset a cursor names, or undefined when it is not one of ours. */
const offsetOf = (cursor: string): number | undefined => {
  const decoded = Buffer.from(cursor, "base64url").toString("utf8");
  if (!decoded.startsWith(PREFIX)) {
    return undefined;
  }
  const offset = Number(decoded.slice(PREFIX.length));
  return Number.isSafeInteger(offset) && offset >= 0 && cursorOf(offset) === cursor
    ? offset
    : undefined;
};

/**
 * The page of `items` that `first` and `after` ask for, each item made into a node by `toNode`:
 * the `first` items after the one `after` points at, at most MAX_PAGE_SIZE (that many when
 * `first` is absent).
 */
export const connectionOf = <A, T>(
  items: ReadonlyArray<A>,
  toNode: (item: A) => T,
  args: { readonly first?: Int | null | undefined; readonly after?: string | null | undefined },
): Effect.Effect<Connection<T>, InvalidPage> =>
  Effect.gen(function* () {
    const { first, after } = args;
    if (first !== null && first !== undefined && first < 0) {
      return yield* new InvalidPage({ reason: "`first` must not be negative." });
    }
    let start = 0;
    if (after !== null && after !== undefined) {
      const offset = offsetOf(after);
      if (offset === undefined || offset >= items.length) {
        return yield* new InvalidPage({ reason: `${after} is not a cursor of this list.` });
      }
      start = offset + 1;
    }
    const count =
      first === null || first === undefined ? MAX_PAGE_SIZE : Math.min(first, MAX_PAGE_SIZE);
    const end = start + count;
    const edges = items
      .slice(start, end)
      .map((item, index) => ({ node: toNode(item), cursor: cursorOf(start + index) }));
    return {
      edges,
      pageInfo: {
        startCursor: edges[0]?.cursor ?? null,
        endCursor: edges.at(-1)?.cursor ?? null,
        hasNextPage: end < items.length,
        hasPreviousPage: start > 1,
      },
    };
  });
