// The playground's limits (docs/plan.html D7): what /graphql/playground (src/playground/server.ts)
// enforces, what the playground page lists, and what the content pipeline checks a query against
// before it links it to the playground. No imports: the page's bundle reads it too.

/** The playground's route, beside /graphql. */
export const PLAYGROUND_PATH = "/graphql/playground";

/** The playground's limits (docs/plan.html D7), which its page lists. */
export const PLAYGROUND_LIMITS = {
  /** The largest request body, in bytes: a larger one gets a 413. */
  maxBodyBytes: 32 * 1024,
  /** The most lexical tokens a document may have: more is a 400 syntax error. */
  maxTokens: 1000,
  /** The deepest field nesting: deeper is a 400, MAX_DEPTH_EXCEEDED. */
  maxDepth: 8,
  /**
   * The longest alias, in characters: longer is a 400 validation error, ALIAS_TOO_LONG. The answer
   * repeats a key once per list item, and the cost estimate counts a field 1 whatever its key, so
   * a key stays short enough for that 1 to cover it.
   */
  maxAliasLength: 32,
  /**
   * How many @defer and @stream an operation may use, one in a fragment counted each time the
   * fragment is spread: more is a 400, TOO_MANY_DEFERRED.
   */
  maxDeferred: 8,
  /**
   * How long one request may take, in milliseconds, from reading its body to writing its answer:
   * it is aborted then (a 504 before the answer has started).
   */
  deadlineMs: 5000,
  /** How many operations may run at once: one more gets a 429. */
  maxConcurrent: 8,
  /** How many documents the server keeps parsed: fewer than its default, as anyone can add one. */
  documentCacheSize: 100,
  /** The 429's Retry-After, in seconds. */
  retryAfterSeconds: 1,
  /**
   * The most an operation may cost, as src/playground/cost.ts estimates it before it runs: more
   * is a 400, QUERY_TOO_COSTLY. A field costs 1 and a large one its size in KiB (FIELD_COSTS), so
   * 1000 keeps an answer's large fields near maxResponseBytes: the estimate refuses up front what
   * would plainly pass the cap, and the cap ends what it underestimates. The page's examples cost
   * 401 at most, and the docs' linked operations 11 at most (test/playgroundCost.test.ts).
   */
  maxCost: 1000,
  /**
   * The most bytes of an answer the playground sends, its last error included: it ends one that
   * would grow past it, with a last error (RESPONSE_TOO_LARGE) where the format has room for one.
   */
  maxResponseBytes: 1024 * 1024,
  /**
   * The longest error message the playground sends, in characters (code points): a longer one is
   * cut there, then "…". A request error (syntax, validation, variables, an unknown operation
   * name) may quote the caller's input whole.
   */
  maxMessageLength: 300,
} as const;

/**
 * What a field whose value can be large costs, by `Type.field`: the size of its largest value, in
 * KiB, rounded up, as JSON. Each is measured in the content index (src/generated/content.json),
 * except a search snippet's, which is bound by construction (at most 162 characters, each escaped
 * to 6 bytes at most and inside a 13-byte <mark> at most). test/playgroundCost.test.ts fails when
 * a value outgrows its cost. Every other field costs 1.
 */
export const FIELD_COSTS = {
  "Page.html": 95,
  "Page.description": 1,
  "CodeSample.typescriptHtml": 32,
  "CodeSample.typescript": 3,
  "CodeSample.sdlHtml": 5,
  "CodeSample.sdl": 2,
  // Above its largest value (10): a version's entry is first rendered in its Version Packages PR,
  // so a cost with no room to spare fails there, on a generated branch.
  "ChangelogEntry.html": 16,
  "SearchHit.snippet": 4,
} as const;

/**
 * What a field that does much work per call costs, by `Type.field`, on top of FIELD_COSTS' sizes:
 * Query.search ranks the whole search index synchronously (about 1.5 ms), which neither the
 * deadline nor the response cap can interrupt, so a budget of 1000 allows fewer than 10 searches
 * in one operation.
 */
export const WORK_COSTS = {
  "Query.search": 100,
} as const;

/** The deepest the docs' own operations go; maxDepth leaves this margin above it. */
export const DEPTH_MARGIN = 3;

/** The most items a connection holds, on every route (src/schema/Connection.ts). */
export const MAX_PAGE_SIZE = 50;
