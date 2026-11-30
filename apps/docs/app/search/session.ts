// The palette's searches (docs/plan.html D6): one subscription at a time. Each keystroke calls
// search(), which first unsubscribes the previous search (in the app, that aborts its request,
// so the server's resolver sees the client leave) and only then subscribes the next one.
//
// A result of a replaced search never reaches the screen, even if it arrives after the next
// search's (a transport that delivers after its unsubscribe, a callback already queued): each
// search has a generation, and a result counts only while its generation is the current one and
// its query is the current query, and only while it is not an earlier stage than the one shown
// (a transport that reconnects replays the search from TITLES). Everything else is dropped.

import { capQuery } from "../../src/services/searchQuery.ts";

/** A search stage, in the order the server sends them. */
export type Stage = "TITLES" | "FULL_TEXT" | "RANKED";

export const STAGES: ReadonlyArray<Stage> = ["TITLES", "FULL_TEXT", "RANKED"];

/** The most hits a stage holds (the server's SearchIndex HIT_LIMIT): a full stage may have more. */
export const HIT_LIMIT = 50;

/**
 * Where a hit is: its sidebar section, then its page when the hit is a heading of a page whose
 * title is not the section's ("Relay › Persisted queries", not "Relay › Relay").
 */
export const hitPath = (hit: {
  readonly title: string;
  readonly pageTitle: string;
  readonly section: string;
}): string =>
  hit.title === hit.pageTitle || hit.pageTitle === hit.section
    ? hit.section
    : `${hit.section} › ${hit.pageTitle}`;

/** "N results", or "50+ results" for a full stage. */
export const resultCount = (count: number): string =>
  count === 1 ? "1 result" : `${count >= HIT_LIMIT ? `${HIT_LIMIT}+` : count} results`;

export interface Hit {
  readonly title: string;
  readonly pageTitle: string;
  readonly section: string;
  readonly url: string;
  /** Escaped HTML with <mark>, from the ranked stage; null before. */
  readonly snippet: string | null;
}

/** One stage of a search, as the server sent it. */
export interface StageResult {
  readonly query: string;
  readonly stage: Stage;
  readonly hits: ReadonlyArray<Hit>;
}

export type Status = "idle" | "searching" | "done" | "failed";

export interface SearchState {
  /** The query as typed. */
  readonly query: string;
  /** The latest stage of the current search; null until its first stage arrives. */
  readonly results: StageResult | null;
  readonly status: Status;
}

export interface SearchObserver {
  readonly next: (result: StageResult) => void;
  readonly complete: () => void;
  readonly error: (error: unknown) => void;
}

/** Starts a search of `query` (trimmed, never empty), and returns its unsubscribe. */
export type StartSearch = (query: string, observer: SearchObserver) => () => void;

export interface SearchSession {
  /** Replaces the current search with one of `query`; an empty query only stops it. */
  readonly search: (query: string) => void;
  /** Stops the current search. */
  readonly dispose: () => void;
  /** Whether a search is running (subscribed, not completed). */
  readonly active: () => boolean;
}

export const IDLE: SearchState = { query: "", results: null, status: "idle" };

export const createSearchSession = (
  start: StartSearch,
  onChange: (state: SearchState) => void,
): SearchSession => {
  let generation = 0;
  let stop: (() => void) | undefined;
  const stopCurrent = () => {
    const current = stop;
    stop = undefined;
    current?.();
  };
  return {
    search: (query) => {
      generation += 1;
      const mine = generation;
      // The previous search is unsubscribed before the next one starts: at most one is active.
      stopCurrent();
      // What is sent: trimmed, and cut to the length the server reads (and echoes).
      const trimmed = capQuery(query.trim()).trim();
      if (trimmed === "") {
        onChange({ ...IDLE, query });
        return;
      }
      let results: StageResult | null = null;
      let finished = false;
      const current = () => mine === generation;
      onChange({ query, results, status: "searching" });
      if (!current()) {
        // Disposed or replaced by onChange itself: never send it.
        return;
      }
      const unsubscribe = start(trimmed, {
        next: (result) => {
          // A reconnecting transport replays the search from its first stage: a stage before the
          // one on screen would step it back, so only the same stage or a later one counts.
          const behind =
            results !== null && STAGES.indexOf(result.stage) < STAGES.indexOf(results.stage);
          if (current() && result.query === trimmed && !behind) {
            results = result;
            onChange({ query, results, status: "searching" });
          }
        },
        complete: () => {
          finished = true;
          if (current()) {
            stop = undefined;
            onChange({ query, results, status: "done" });
          }
        },
        error: () => {
          finished = true;
          if (current()) {
            stop = undefined;
            onChange({ query, results, status: "failed" });
          }
        },
      });
      if (!finished) {
        if (current()) {
          // Still the current search, and running: keep its unsubscribe.
          stop = unsubscribe;
        } else {
          // Replaced while it started (a search() from one of its callbacks): stop it now.
          unsubscribe();
        }
      }
    },
    dispose: () => {
      generation += 1;
      stopCurrent();
    },
    active: () => stop !== undefined,
  };
};
