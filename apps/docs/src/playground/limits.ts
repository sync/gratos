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
  /** How long one operation may run, in milliseconds, before it is aborted. */
  deadlineMs: 5000,
  /** How many operations may run at once: one more gets a 429. */
  maxConcurrent: 8,
  /** The 429's Retry-After, in seconds. */
  retryAfterSeconds: 1,
} as const;

/** The deepest the docs' own operations go; maxDepth leaves this margin above it. */
export const DEPTH_MARGIN = 3;

/** The most items a connection holds, on every route (src/schema/Connection.ts). */
export const MAX_PAGE_SIZE = 50;
