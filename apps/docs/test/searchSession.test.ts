// The palette's searches (app/search/session.ts) and its recent searches (app/search/recent.ts),
// docs/plan.html D6: each keystroke unsubscribes the previous search before the next one starts,
// so at most one is active, and none once the last completes; a result of a replaced search never
// reaches the screen, even when its transport delivers it after the next search's (the fake here
// ignores its unsubscribe, the worst case). Recent searches survive storage that is missing or
// throws.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  addRecent,
  clearRecent,
  MAX_RECENT,
  readRecent,
  RECENT_KEY,
} from "../app/search/recent.ts";
import { searchHref } from "../app/components/searchPalette.tsx";
import { createSearchSession, hitPath } from "../app/search/session.ts";
import { capQuery, MAX_QUERY_LENGTH } from "../src/services/searchQuery.ts";
import type { SearchObserver, SearchState, StageResult } from "../app/search/session.ts";

/** A stage of `query`, with one hit. */
const result = (query: string, stage: StageResult["stage"]): StageResult => ({
  query,
  stage,
  hits: [{ title: query, pageTitle: query, section: "S", url: `/docs/${query}`, snippet: null }],
});

/** A transport that records what happens, and ignores unsubscribes: it delivers late. */
const fakeTransport = () => {
  const log: Array<string> = [];
  const observers = new Map<string, SearchObserver>();
  let active = 0;
  let maxActive = 0;
  const start = (query: string, observer: SearchObserver) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    log.push(`start ${query}`);
    observers.set(query, observer);
    let stopped = false;
    return () => {
      if (!stopped) {
        stopped = true;
        active -= 1;
        log.push(`stop ${query}`);
      }
    };
  };
  return {
    log,
    start,
    active: () => active,
    maxActive: () => maxActive,
    /** Delivers a stage of `query`, whether or not it was unsubscribed. */
    deliver: (query: string, stage: StageResult["stage"]) => {
      observers.get(query)?.next(result(query, stage));
    },
    complete: (query: string) => {
      observers.get(query)?.complete();
      active -= 1;
    },
  };
};

describe("a hit's path", () => {
  it("names the section, and the page only when it is not the section's name", () => {
    const hit = { title: "Trusted documents", pageTitle: "Plugins", section: "Server" };
    expect(hitPath(hit)).toBe("Server › Plugins");
    expect(hitPath({ ...hit, pageTitle: "Server" })).toBe("Server");
    expect(hitPath({ ...hit, title: "Plugins" })).toBe("Server");
  });
});

describe("the search session", () => {
  it("unsubscribes the previous search before the next starts: one active at a time", () => {
    const transport = fakeTransport();
    const states: Array<SearchState> = [];
    const session = createSearchSession(transport.start, (state) => {
      states.push(state);
    });
    for (const query of ["r", "re", "rel", "rela", "relay"]) {
      session.search(query);
      expect(transport.active()).toBe(1);
    }
    expect(transport.maxActive()).toBe(1);
    expect(transport.log).toEqual([
      "start r",
      "stop r",
      "start re",
      "stop re",
      "start rel",
      "stop rel",
      "start rela",
      "stop rela",
      "start relay",
    ]);
    expect(session.active()).toBe(true);
    transport.deliver("relay", "TITLES");
    transport.deliver("relay", "FULL_TEXT");
    transport.deliver("relay", "RANKED");
    transport.complete("relay");
    expect(session.active()).toBe(false);
    expect(transport.active()).toBe(0);
    expect(states.at(-1)).toMatchObject({ query: "relay", status: "done" });
    expect(states.at(-1)?.results?.stage).toBe("RANKED");
  });

  it("never shows a replaced search's result, even one delivered after the next search's", () => {
    const transport = fakeTransport();
    let state: SearchState | undefined;
    const session = createSearchSession(transport.start, (next) => {
      state = next;
    });
    session.search("rel");
    transport.deliver("rel", "TITLES");
    session.search("relay");
    transport.deliver("relay", "TITLES");
    expect(state?.results?.query).toBe("relay");
    // The replaced search's later stages arrive after the current one's first.
    transport.deliver("rel", "FULL_TEXT");
    transport.deliver("rel", "RANKED");
    transport.complete("rel");
    expect(state).toMatchObject({ query: "relay", status: "searching" });
    expect(state?.results).toMatchObject({ query: "relay", stage: "TITLES" });
    transport.deliver("relay", "RANKED");
    expect(state?.results).toMatchObject({ query: "relay", stage: "RANKED" });
  });

  it("drops a result for another query, and shows nothing for an empty one", () => {
    const transport = fakeTransport();
    let state: SearchState | undefined;
    const session = createSearchSession(
      (query, observer) =>
        transport.start(query, {
          ...observer,
          // The transport answers with the wrong query.
          next: (result) => {
            observer.next({ ...result, query: `${result.query}!` });
          },
        }),
      (next) => {
        state = next;
      },
    );
    session.search("relay");
    transport.deliver("relay", "TITLES");
    expect(state?.results).toBeNull();
    session.search("  ");
    expect(transport.active()).toBe(0);
    expect(state).toEqual({ query: "  ", results: null, status: "idle" });
  });

  it("never steps back to an earlier stage: a reconnect's replayed TITLES keeps RANKED", () => {
    const transport = fakeTransport();
    let state: SearchState | undefined;
    const session = createSearchSession(transport.start, (next) => {
      state = next;
    });
    session.search("relay");
    transport.deliver("relay", "TITLES");
    transport.deliver("relay", "FULL_TEXT");
    transport.deliver("relay", "RANKED");
    // The connection drops and the transport subscribes again: the same search, from the start.
    transport.deliver("relay", "TITLES");
    expect(state?.results?.stage).toBe("RANKED");
    transport.deliver("relay", "FULL_TEXT");
    expect(state?.results?.stage).toBe("RANKED");
    // The same stage again replaces it.
    transport.deliver("relay", "RANKED");
    expect(state?.results?.stage).toBe("RANKED");
    transport.complete("relay");
    expect(state).toMatchObject({ status: "done", results: { stage: "RANKED" } });
  });

  it("sends a long query cut to 200 characters, and shows the stage echoing it", () => {
    const transport = fakeTransport();
    let state: SearchState | undefined;
    const session = createSearchSession(transport.start, (next) => {
      state = next;
    });
    const long = `  relay ${"x".repeat(20_200)}`;
    const sent = long.trim().slice(0, MAX_QUERY_LENGTH);
    session.search(long);
    expect(transport.log).toEqual([`start ${sent}`]);
    transport.deliver(sent, "TITLES");
    expect(state?.query).toBe(long);
    expect(state?.results).toMatchObject({ query: sent, stage: "TITLES" });
  });

  it("never cuts an emoji in half: 199 characters and an emoji send 199, and link to them", () => {
    const transport = fakeTransport();
    let state: SearchState | undefined;
    const session = createSearchSession(transport.start, (next) => {
      state = next;
    });
    const typed = `${"a".repeat(199)}😀`;
    session.search(typed);
    expect(transport.log).toEqual([`start ${"a".repeat(199)}`]);
    expect(capQuery(typed)).toBe("a".repeat(199));
    expect(capQuery(`${"a".repeat(198)}😀`)).toBe(`${"a".repeat(198)}😀`);
    expect(state?.status).toBe("searching");
    // Enter before the first stage opens /search with the query the palette sent.
    expect(searchHref(typed)).toBe(`/search?q=${"a".repeat(199)}`);
    // A lone surrogate anywhere in the query never makes the link throw.
    expect(searchHref("a\uD83Db")).toBe(`/search?q=a${encodeURIComponent("\uFFFD")}b`);
  });

  it("stops its search on dispose, and ignores what comes after", () => {
    const transport = fakeTransport();
    const states: Array<SearchState> = [];
    const session = createSearchSession(transport.start, (state) => {
      states.push(state);
    });
    session.search("relay");
    session.dispose();
    expect(transport.active()).toBe(0);
    const seen = states.length;
    transport.deliver("relay", "TITLES");
    transport.complete("relay");
    expect(states).toHaveLength(seen);
  });

  it("never starts a search disposed or replaced while it reports Searching…", () => {
    const transport = fakeTransport();
    const disposing = createSearchSession(transport.start, (state) => {
      if (state.status === "searching") {
        disposing.dispose();
      }
    });
    disposing.search("relay");
    expect(transport.log).toEqual([]);
    expect(disposing.active()).toBe(false);

    const replacing = createSearchSession(transport.start, (state) => {
      if (state.query === "rel") {
        replacing.search("relay");
      }
    });
    replacing.search("rel");
    expect(transport.log).toEqual(["start relay"]);
    expect(transport.maxActive()).toBe(1);
    expect(replacing.active()).toBe(true);
  });
});

/** A localStorage over a Map. */
const memoryStorage = (): Storage => {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
};

describe("recent searches", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the newest first, each once, at most five, and clears them", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    expect(readRecent()).toEqual([]);
    for (const query of ["a", "b", "c", "a", "d", "e", "f", "  "]) {
      addRecent(query);
    }
    expect(readRecent()).toEqual(["f", "e", "d", "a", "c"]);
    expect(readRecent()).toHaveLength(MAX_RECENT);
    clearRecent();
    expect(readRecent()).toEqual([]);
  });

  it("reads anything else stored under its key as none", () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    storage.setItem(RECENT_KEY, "{not json");
    expect(readRecent()).toEqual([]);
    storage.setItem(RECENT_KEY, JSON.stringify({ a: 1 }));
    expect(readRecent()).toEqual([]);
    storage.setItem(RECENT_KEY, JSON.stringify(["ok", 3, "", "fine"]));
    expect(readRecent()).toEqual(["ok", "fine"]);
  });

  it("works, keeping nothing, when storage throws or is missing", () => {
    const throwing: Storage = {
      length: 0,
      clear: () => {
        throw new Error("blocked");
      },
      key: () => null,
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    vi.stubGlobal("localStorage", throwing);
    expect(readRecent()).toEqual([]);
    expect(addRecent("relay")).toEqual(["relay"]);
    expect(() => {
      clearRecent();
    }).not.toThrow();
    vi.stubGlobal("localStorage", undefined);
    expect(readRecent()).toEqual([]);
    expect(addRecent("relay")).toEqual(["relay"]);
  });
});
