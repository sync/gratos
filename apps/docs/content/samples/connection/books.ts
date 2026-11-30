import type { Int } from "gratos";
import { Effect } from "effect";

/** @gqlType */
export type Connection<T> = {
  /** @gqlField */
  readonly edges: ReadonlyArray<Edge<T>>;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly pageInfo: PageInfo;
};

/** @gqlType */
export type Edge<T> = {
  /** @gqlField */
  readonly node: T;
  /** @gqlField */
  readonly cursor: string;
};

/** @gqlType */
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

/** @gqlType */
export type Book = {
  /** @gqlField */
  readonly title: string;
};

const BOOKS: ReadonlyArray<Book> = [{ title: "Dune" }, { title: "Emma" }, { title: "Ulysses" }];

/** Every book, `first` at a time. @gqlQueryField */
export function books(first: Int, after?: string | null): Effect.Effect<Connection<Book>> {
  if (first < 0) {
    // The connection spec makes a negative `first` an error.
    return Effect.die(new RangeError("`first` must not be negative."));
  }
  return Effect.sync(() => {
    const start = after === null || after === undefined ? 0 : Number(after) + 1;
    const edges = BOOKS.slice(start, start + first).map((node, index) => ({
      node,
      cursor: String(start + index),
    }));
    return {
      edges,
      pageInfo: {
        startCursor: edges[0]?.cursor ?? null,
        endCursor: edges.at(-1)?.cursor ?? null,
        hasNextPage: start + first < BOOKS.length,
        hasPreviousPage: start > 1,
      },
    };
  });
}
