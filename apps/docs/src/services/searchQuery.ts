// A search's query, as both sides read it (docs/plan.html D6): the server's SearchIndex and
// Subscription.search, and the palette and /search in the browser. Nothing here imports anything,
// so the client bundle takes it without the server's services.
//
// A query is cut to MAX_QUERY_LENGTH characters before it is sent (the palette, /search's loaders)
// and before it is echoed (Search.ts), and read as at most MAX_TERMS terms: by the index, and by
// the palette's highlighting.

/** The longest query read, in characters; the rest is ignored. */
export const MAX_QUERY_LENGTH = 200;
/** The most terms read from a query; the rest are ignored. */
export const MAX_TERMS = 8;

/** `query`, cut to MAX_QUERY_LENGTH characters. */
export const capQuery = (query: string): string => query.slice(0, MAX_QUERY_LENGTH);

/** A query, normalized: lower case, whitespace collapsed, cut to MAX_QUERY_LENGTH. */
export const normalizeQuery = (query: string): string =>
  capQuery(query).toLowerCase().replaceAll(/\s+/g, " ").trim();

/** A query's terms: at most MAX_TERMS, each once. */
export const termsOf = (query: string): ReadonlyArray<string> => {
  const normalized = normalizeQuery(query);
  if (normalized === "") {
    return [];
  }
  return [...new Set(normalized.split(" "))].slice(0, MAX_TERMS);
};
