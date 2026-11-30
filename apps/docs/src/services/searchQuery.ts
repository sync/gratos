// A search's query, as both sides read it (docs/plan.html D6): the server's SearchIndex and
// Subscription.search, and the palette and /search in the browser. Nothing here imports anything,
// so the client bundle takes it without the server's services.
//
// A query is cut to MAX_QUERY_LENGTH characters before it is sent (the palette, /search's loaders)
// and before it is echoed (Search.ts), and read as at most MAX_TERMS terms: by the index, and by
// the palette's highlighting. The index's phrase bonus reads the words up to the last term read.

/** The longest query read, in characters; the rest is ignored. */
export const MAX_QUERY_LENGTH = 200;
/** The most terms read from a query; the rest are ignored. */
export const MAX_TERMS = 8;

/**
 * `query`, cut to MAX_QUERY_LENGTH characters (UTF-16 code units), never inside a surrogate pair:
 * a cut that would split one (an emoji at the limit) drops its first half too.
 */
export const capQuery = (query: string): string => {
  const capped = query.slice(0, MAX_QUERY_LENGTH);
  return /[\uD800-\uDBFF]$/u.test(capped) ? capped.slice(0, -1) : capped;
};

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

/**
 * A query's phrase: its words, normalized, up to the first word that would be a term past
 * MAX_TERMS, so an ignored term never changes a phrase bonus.
 */
export const phraseOf = (query: string): string => {
  const words: Array<string> = [];
  const terms = new Set<string>();
  for (const word of normalizeQuery(query).split(" ")) {
    if (!terms.has(word) && terms.size === MAX_TERMS) {
      break;
    }
    terms.add(word);
    words.push(word);
  }
  return words.join(" ");
};
