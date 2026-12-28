// Where a page is within its route: its search, its fragment, and its history entry's key, as React
// Router's useLocation says. A page keeps one from mount to unmount; what changes it is a move that
// does not load the page again (lib/navigate.ts, moveTo).

/** What `useLocation` adds to a page's path. */
export interface Spot {
  /** The history entry's key: each has its own (keepKey), or "default" on the server. */
  readonly key: string;
  readonly search: string;
  readonly hash: string;
}

/** A page's spot, which changes as the reader moves on the page. */
export interface Where {
  readonly get: () => Spot;
  readonly set: (spot: Spot) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export const makeWhere = (initial: Spot): Where => {
  let spot = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => spot,
    set: (next) => {
      spot = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** The key a history entry keeps in its state, where React Router keeps its own. */
const keyOfState = (state: unknown): string =>
  typeof state === "object" && state !== null && "key" in state && typeof state.key === "string"
    ? state.key
    : "default";

/** A new entry's key. Not randomUUID, which a page over plain HTTP does not have. */
export const newKey = (): string => crypto.getRandomValues(new Uint32Array(3)).join("-");

/** The history entry's state, as an object. */
export const stateNow = (): object => {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null ? state : {};
};

/**
 * Gives the history entry a key if it has none: the browser made it, for a load or a fragment. The
 * compile editor writes to the entry whose key is its own, so no two may share one.
 */
export const keepKey = (): void => {
  if (keyOfState(window.history.state) === "default") {
    window.history.replaceState({ ...stateNow(), key: newKey() }, "");
  }
};

/** The spot the browser is at. */
export const spotNow = (): Spot => ({
  key: keyOfState(window.history.state),
  search: window.location.search,
  hash: window.location.hash,
});
