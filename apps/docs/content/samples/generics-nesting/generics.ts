import type { Int } from "gratos";

/** @gqlType */
type Connection<T> = {
  /** @gqlField */
  edges: Edge<T>[];
  /** @gqlField */
  pageInfo: PageInfo;
};

/** @gqlType */
type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlType */
type PageInfo = {
  /** @gqlField */
  hasNextPage: boolean;
};

/** @gqlType */
type Counted<T> = {
  /** @gqlField */
  items: T;
  /** @gqlField */
  total: Int;
};

/** @gqlType */
type Review = {
  /** @gqlField */
  body: string;
};

/** @gqlType */
type User = {
  /** @gqlField */
  reviews: Counted<Connection<Review>>;
};
