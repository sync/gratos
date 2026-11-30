/** @gqlType */
type Edge<T> = {
  /** @gqlField */
  node: T;
  /** @gqlField */
  cursor: string;
};

/** @gqlUnion */
type Result<T> = T | GqlError;

/** @gqlType */
type GqlError = {
  __typename: "GqlError";
  /** @gqlField */
  message: string;
};

/** @gqlType */
type Upload = {
  __typename: "Upload";
  /** @gqlField */
  url: string;
};

/** @gqlQueryField */
export function lastUpload(): Result<Upload> {
  return { __typename: "Upload", url: "https://example.com/cat.png" };
}

/** @gqlQueryField */
export function firstUpload(): Edge<Upload> {
  return {
    node: { __typename: "Upload", url: "https://example.com/dog.png" },
    cursor: "0",
  };
}
