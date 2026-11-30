// Recent searches (docs/plan.html D6), kept in the browser: the queries a reader opened a result
// of, newest first, at most MAX_RECENT, in localStorage. Every access is in a try/catch: storage
// can be missing, blocked or full, and then the palette simply has no recent searches.

export const RECENT_KEY = "gratos-recent-searches";
export const MAX_RECENT = 5;

/** What `storage` holds under RECENT_KEY, as a list of queries: anything else is none. */
const parse = (stored: string | null): Array<string> => {
  if (stored === null) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(stored);
    return Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === "string" && item.trim() !== "")
          .slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
};

const storage = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

/** The recent searches, newest first. */
export const readRecent = (): Array<string> => {
  try {
    return parse(storage()?.getItem(RECENT_KEY) ?? null);
  } catch {
    return [];
  }
};

/** Puts `query` first (once), keeps MAX_RECENT, and returns the new list. */
export const addRecent = (query: string): Array<string> => {
  const trimmed = query.trim();
  const next =
    trimmed === ""
      ? readRecent()
      : [trimmed, ...readRecent().filter((item) => item !== trimmed)].slice(0, MAX_RECENT);
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not kept: storage is optional.
  }
  return next;
};

/** Forgets every recent search. */
export const clearRecent = (): void => {
  try {
    storage()?.removeItem(RECENT_KEY);
  } catch {
    // Nothing kept, nothing to clear.
  }
};
