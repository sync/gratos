// Search (docs/plan.html D6): Subscription.search sends a search's three stages as three events
// (title matches at once, then full-text matches, then the ranked matches with snippets), and
// each keystroke of the ⌘K palette replaces the previous subscription, so typing exercises the
// server's cancellation path (F5). Query.search answers the last stage alone: the /search page,
// which works without JavaScript. Both read the SearchIndex service (src/services/SearchIndex.ts).
import { Effect, Stream } from "effect";

import { endOf, Probe } from "../services/Probe.ts";
import { SearchIndex } from "../services/SearchIndex.ts";
import type { SearchHitRow } from "../services/SearchIndex.ts";
import { capQuery } from "../services/searchQuery.ts";

/**
 * The stages of a search, in the order Subscription.search sends them.
 * @gqlEnum
 */
export type SearchStage =
  /** The pages and headings whose title holds every term. */
  | "TITLES"
  /** The pages and sections whose title or text holds every term, the title matches first. */
  | "FULL_TEXT"
  /** The same matches, ranked, each with a snippet: the last stage. */
  | "RANKED";

const STAGES: ReadonlyArray<SearchStage> = ["TITLES", "FULL_TEXT", "RANKED"];

/** A page, or a section of a page under its heading, that matches a search. @gqlType */
export class SearchHit {
  /** The heading's text, or the page's title. @gqlField */
  readonly title: string;
  /** The title of the page it is on. @gqlField */
  readonly pageTitle: string;
  /** The title of the page's sidebar section. @gqlField */
  readonly section: string;
  /** Its URL: the page's, with the heading's anchor. @gqlField */
  readonly url: string;
  /**
   * The text around the match, as HTML: escaped, with each term in <mark> and no other markup.
   * Null before the ranked stage.
   * @gqlField
   */
  readonly snippet: string | null;

  constructor(row: SearchHitRow) {
    this.title = row.title;
    this.pageTitle = row.pageTitle;
    this.section = row.section;
    this.url = `/docs/${row.slug}${row.anchor === null ? "" : `#${row.anchor}`}`;
    this.snippet = row.snippet;
  }
}

/** One stage of a search. @gqlType */
export class SearchResults {
  /** The query, as it was sent, cut to its first 200 characters (the rest is never read). @gqlField */
  readonly query: string;
  /** @gqlField */
  readonly stage: SearchStage;
  /** Its hits, at most 50, best first. @gqlField */
  readonly hits: ReadonlyArray<SearchHit>;

  constructor(query: string, stage: SearchStage, rows: ReadonlyArray<SearchHitRow>) {
    this.query = query;
    this.stage = stage;
    this.hits = rows.map((row) => new SearchHit(row));
  }
}

/** One stage of a search, from the index. */
const stageOf = (
  query: string,
  stage: SearchStage,
): Effect.Effect<SearchResults, never, SearchIndex> =>
  Effect.gen(function* () {
    const index = yield* SearchIndex;
    const rows =
      stage === "TITLES"
        ? yield* index.titles(query)
        : stage === "FULL_TEXT"
          ? yield* index.fullText(query)
          : yield* index.ranked(query);
    return new SearchResults(query, stage, rows);
  });

/**
 * Searches the documentation: the ranked matches, with snippets (Subscription.search's last
 * stage).
 * @gqlQueryField
 */
export function search(query: string): Effect.Effect<SearchResults, never, SearchIndex> {
  return Effect.gen(function* () {
    const capped = capQuery(query);
    const index = yield* SearchIndex;
    return new SearchResults(capped, "RANKED", yield* index.answer(capped));
  });
}

/**
 * Searches the documentation in three stages, one event each: title matches at once, then
 * full-text matches, then the ranked matches with snippets; then completes. A client that types
 * replaces the subscription on each keystroke.
 * @gqlSubscriptionField search
 */
export function searchStages(
  query: string,
): Stream.Stream<SearchResults, never, SearchIndex | Probe> {
  // Cut before it is echoed: a 20,000-character query is not sent back in each event.
  const capped = capQuery(query);
  return Stream.fromIterable(STAGES).pipe(
    Stream.mapEffect((stage) => stageOf(capped, stage)),
    Stream.onExit((exit) =>
      Effect.gen(function* () {
        const probe = yield* Probe;
        yield* probe.record({ field: "Subscription.search", end: endOf(exit), detail: capped });
      }),
    ),
  );
}
