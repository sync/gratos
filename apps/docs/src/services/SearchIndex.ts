// Search over the documentation (docs/plan.html D6): an in-memory index of the content index's
// pages, built once, when the layer is built (at startup), and read in three stages, one event
// each of Subscription.search (src/schema/Search.ts):
//
// 1. titles: the documents whose title (a page's title, or a heading's text) holds every term;
// 2. fullText: the documents whose title or text holds every term, the title matches first;
// 3. ranked: the same matches, ranked by score, each with a snippet. Query.search answers this
//    stage alone.
//
// A document is a page's introduction (its text before its first h2 or h3) or one of its h2 or h3
// sections, so a hit links to the heading it is under. Its text is the prose of the page's HTML:
// code samples and code blocks are left out (their tokens would match almost every query), inline
// code is kept. The query is cut to 200 characters and split on whitespace into at most 8 terms;
// every term must occur (AND), as a case-insensitive substring, so the last, half-typed word still
// matches as a prefix.
//
// The score, for each term: 10 when the title holds it, 3 more when a word of the title starts
// with it, 2 when the page's title holds it (a section of a page about the term), and its count in
// the text, at most 5. Then 15 when the title holds the whole query, and 5 when the text does. Ties
// keep the navigation's order. No dependency, no stemming, no fuzzy matching: a weighted count is
// enough for 54 pages, and keeps every stage well under a millisecond.
//
// A snippet is at most about 160 characters of the text around the first match, cut at word
// boundaries, HTML-escaped, with every occurrence of a term wrapped in <mark>. It is the only
// HTML a search returns, and it holds no markup but <mark>.
import { Context, Effect, Latch, Layer } from "effect";

import { Content } from "./Content.ts";
import type { ContentIndex, PageRow, SectionRow } from "./Content.ts";

/** The most hits a stage holds. */
export const HIT_LIMIT = 50;
/** The longest query read, in characters; the rest is ignored. */
export const MAX_QUERY_LENGTH = 200;
/** The most terms read from a query; the rest are ignored. */
export const MAX_TERMS = 8;
const SNIPPET_BEFORE = 50;
const SNIPPET_AFTER = 110;

/** A searchable document: a page's introduction, or one of its sections. */
export interface SearchDocument {
  readonly slug: string;
  /** The heading's anchor; null for the page's introduction. */
  readonly anchor: string | null;
  /** The heading's text, or the page's title for its introduction. */
  readonly title: string;
  readonly pageTitle: string;
  /** The title of its sidebar section. */
  readonly section: string;
  /** Its prose, as plain text, whitespace collapsed. */
  readonly text: string;
  /** Its place in the navigation: the order ties keep. */
  readonly order: number;
  readonly titleLower: string;
  readonly pageTitleLower: string;
  readonly textLower: string;
}

/** One result of a search. */
export interface SearchHitRow {
  readonly slug: string;
  readonly anchor: string | null;
  readonly title: string;
  readonly pageTitle: string;
  readonly section: string;
  /** Its score: only the ranked stage sets it (null before). */
  readonly score: number | null;
  /** The text around the match, as HTML with <mark>; only the ranked stage sets it. */
  readonly snippet: string | null;
}

const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

/** Decodes the entities of rendered HTML (named, decimal and hexadecimal). */
export const decodeEntities = (text: string): string =>
  text.replaceAll(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith("#")) {
      return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    }
    return ENTITIES.get(name.toLowerCase()) ?? match;
  });

/** Escapes text for HTML. */
export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** Elements whose tags join words (inline): every other tag separates them. */
const INLINE = /^<\/?(?:a|code|em|strong|span|kbd|mark|b|i|sub|sup)\b[^>]*>$/i;

/** The prose of rendered HTML, as plain text: no code sample, no code block, no tag. */
export const proseOf = (html: string): string =>
  decodeEntities(
    html
      .replaceAll(/<figure\b[\s\S]*?<\/figure>/gi, " ")
      .replaceAll(/<pre\b[\s\S]*?<\/pre>/gi, " ")
      .replaceAll(/<svg\b[\s\S]*?<\/svg>/gi, " ")
      .replaceAll(/<button\b[\s\S]*?<\/button>/gi, " ")
      .replaceAll(/<[^>]+>/g, (tag) => (INLINE.test(tag) ? "" : " ")),
  )
    .replaceAll(/\s+/g, " ")
    .trim();

const HEADING = /<h([23])\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/gi;

/** Where a document starts in its page's HTML: its heading's anchor and text, or none. */
interface Part {
  readonly anchor: string | null;
  readonly title: string;
  readonly start: number;
}

/** A page's documents: its introduction, then one per h2 or h3 section. */
export const documentsOf = (
  page: PageRow,
  section: string,
  firstOrder: number,
): Array<SearchDocument> => {
  const parts: Array<Part & { readonly html: string }> = [];
  let current: Part = { anchor: null, title: page.title, start: 0 };
  for (const match of page.html.matchAll(HEADING)) {
    parts.push({ ...current, html: page.html.slice(current.start, match.index) });
    current = {
      anchor: match[2] ?? null,
      title: proseOf(match[3] ?? ""),
      start: match.index + match[0].length,
    };
  }
  parts.push({ ...current, html: page.html.slice(current.start) });
  return parts.map((part, index) => {
    const text = proseOf(part.html);
    return {
      slug: page.slug,
      anchor: part.anchor,
      title: part.title,
      pageTitle: page.title,
      section,
      text,
      order: firstOrder + index,
      titleLower: part.title.toLowerCase(),
      pageTitleLower: page.title.toLowerCase(),
      textLower: text.toLowerCase(),
    };
  });
};

/** The index's documents, in navigation order. */
export const buildDocuments = (
  pages: ReadonlyArray<PageRow>,
  sections: ReadonlyArray<SectionRow>,
): ReadonlyArray<SearchDocument> => {
  const sectionTitles = new Map(sections.map((section) => [section.slug, section.title]));
  const documents: Array<SearchDocument> = [];
  for (const page of pages) {
    documents.push(
      ...documentsOf(page, sectionTitles.get(page.section) ?? page.section, documents.length),
    );
  }
  return documents;
};

/** A query, normalized: lower case, whitespace collapsed, cut to MAX_QUERY_LENGTH. */
export const normalizeQuery = (query: string): string =>
  query.slice(0, MAX_QUERY_LENGTH).toLowerCase().replaceAll(/\s+/g, " ").trim();

/** A query's terms: at most MAX_TERMS, each once, the longest first (for highlighting). */
export const termsOf = (query: string): ReadonlyArray<string> => {
  const normalized = normalizeQuery(query);
  if (normalized === "") {
    return [];
  }
  return [...new Set(normalized.split(" "))].slice(0, MAX_TERMS);
};

const countOf = (text: string, term: string): number => {
  let count = 0;
  let at = text.indexOf(term);
  while (at !== -1 && count < 5) {
    count += 1;
    at = text.indexOf(term, at + term.length);
  }
  return count;
};

const startsAWord = (text: string, term: string): boolean => {
  let at = text.indexOf(term);
  while (at !== -1) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text.charAt(at - 1))) {
      return true;
    }
    at = text.indexOf(term, at + 1);
  }
  return false;
};

/** The score of a document that matches `terms` (see the header for the weights). */
export const scoreOf = (
  document: SearchDocument,
  terms: ReadonlyArray<string>,
  phrase: string,
): number => {
  let score = 0;
  for (const term of terms) {
    if (document.titleLower.includes(term)) {
      score += 10;
      if (startsAWord(document.titleLower, term)) {
        score += 3;
      }
    }
    if (document.pageTitleLower.includes(term)) {
      score += 2;
    }
    score += countOf(document.textLower, term);
  }
  if (terms.length > 1) {
    if (document.titleLower.includes(phrase)) {
      score += 15;
    }
    if (document.textLower.includes(phrase)) {
      score += 5;
    }
  }
  return score;
};

/** Wraps every occurrence of a term in `text` in <mark>, escaping the rest. */
export const highlight = (text: string, terms: ReadonlyArray<string>): string => {
  const lower = text.toLowerCase();
  // Longest first, so a longer term wins where two overlap.
  const sorted = terms.toSorted((a, b) => b.length - a.length);
  let html = "";
  let at = 0;
  while (at < text.length) {
    let next = -1;
    let length = 0;
    for (const term of sorted) {
      const found = lower.indexOf(term, at);
      if (found !== -1 && (next === -1 || found < next)) {
        next = found;
        length = term.length;
      }
    }
    if (next === -1) {
      break;
    }
    html += `${escapeHtml(text.slice(at, next))}<mark>${escapeHtml(text.slice(next, next + length))}</mark>`;
    at = next + length;
  }
  return html + escapeHtml(text.slice(at));
};

/** The text around the first match, cut at word boundaries, highlighted. */
export const snippetOf = (
  document: SearchDocument,
  terms: ReadonlyArray<string>,
  phrase: string,
): string | null => {
  const { text, textLower } = document;
  if (text === "") {
    return null;
  }
  let first = terms.length > 1 ? textLower.indexOf(phrase) : -1;
  if (first === -1) {
    for (const term of terms) {
      const found = textLower.indexOf(term);
      if (found !== -1 && (first === -1 || found < first)) {
        first = found;
      }
    }
  }
  // A title match alone: the start of the text.
  const anchor = Math.max(first, 0);
  let start = Math.max(0, anchor - SNIPPET_BEFORE);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    start = space === -1 || space >= anchor ? start : space + 1;
  }
  let end = Math.min(text.length, anchor + SNIPPET_AFTER);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    end = space > anchor ? space : end;
  }
  const body = highlight(text.slice(start, end), terms);
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
};

const hitOf = (
  document: SearchDocument,
  score: number | null,
  snippet: string | null,
): SearchHitRow => ({
  slug: document.slug,
  anchor: document.anchor,
  title: document.title,
  pageTitle: document.pageTitle,
  section: document.section,
  score,
  snippet,
});

const holdsAll = (text: string, terms: ReadonlyArray<string>): boolean =>
  terms.every((term) => text.includes(term));

const titleMatches = (documents: ReadonlyArray<SearchDocument>, terms: ReadonlyArray<string>) =>
  terms.length === 0 ? [] : documents.filter((document) => holdsAll(document.titleLower, terms));

/** Every document that holds every term in its title or text: title matches first. */
const fullTextMatches = (
  documents: ReadonlyArray<SearchDocument>,
  terms: ReadonlyArray<string>,
): Array<SearchDocument> => {
  if (terms.length === 0) {
    return [];
  }
  const titles: Array<SearchDocument> = [];
  const texts: Array<SearchDocument> = [];
  for (const document of documents) {
    if (holdsAll(document.titleLower, terms)) {
      titles.push(document);
    } else if (
      terms.every((term) => document.titleLower.includes(term) || document.textLower.includes(term))
    ) {
      texts.push(document);
    }
  }
  return [...titles, ...texts];
};

/** The three stages over `documents`, as plain functions (the service wraps them in Effects). */
export const searchStages = (documents: ReadonlyArray<SearchDocument>) => ({
  titles: (query: string): ReadonlyArray<SearchHitRow> =>
    titleMatches(documents, termsOf(query))
      .slice(0, HIT_LIMIT)
      .map((document) => hitOf(document, null, null)),
  fullText: (query: string): ReadonlyArray<SearchHitRow> =>
    fullTextMatches(documents, termsOf(query))
      .slice(0, HIT_LIMIT)
      .map((document) => hitOf(document, null, null)),
  ranked: (query: string): ReadonlyArray<SearchHitRow> => {
    const terms = termsOf(query);
    const phrase = normalizeQuery(query);
    return fullTextMatches(documents, terms)
      .map((document) => ({ document, score: scoreOf(document, terms, phrase) }))
      .toSorted((a, b) => b.score - a.score || a.document.order - b.document.order)
      .slice(0, HIT_LIMIT)
      .map(({ document, score }) => hitOf(document, score, snippetOf(document, terms, phrase)));
  },
});

/**
 * Holds the second stage of every search while it is closed (SearchIndex.gated): a test closes it,
 * types, and opens it, so the next keystroke always reaches the server before the previous
 * search's second stage. Open by default.
 */
export class SearchGate extends Context.Service<
  SearchGate,
  {
    /** Holds the second stage of every search from now on. */
    readonly hold: () => void;
    /** Lets every held and later search through. */
    readonly release: () => void;
    /** Waits while the gate is closed. */
    readonly pass: Effect.Effect<void>;
    /** How many searches are held now. */
    readonly held: () => number;
  }
>()("docs/services/SearchGate") {
  static readonly layer = Layer.sync(SearchGate)(() => {
    const latch = Latch.makeUnsafe(true);
    let held = 0;
    return {
      hold: () => {
        latch.closeUnsafe();
      },
      release: () => {
        latch.openUnsafe();
      },
      pass: Effect.suspend(() => {
        if (latch.isOpen()) {
          return Effect.void;
        }
        held += 1;
        return latch.await.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              held -= 1;
            }),
          ),
        );
      }),
      held: () => held,
    };
  });
}

export interface SearchIndexService {
  /** Stage 1: title matches. */
  readonly titles: (query: string) => Effect.Effect<ReadonlyArray<SearchHitRow>>;
  /** Stage 2: title and full-text matches, title matches first. */
  readonly fullText: (query: string) => Effect.Effect<ReadonlyArray<SearchHitRow>>;
  /** Stage 3: the same matches, ranked, with snippets. */
  readonly ranked: (query: string) => Effect.Effect<ReadonlyArray<SearchHitRow>>;
}

const serviceOver = (index: Pick<ContentIndex, "pages" | "sections">): SearchIndexService => {
  const stages = searchStages(buildDocuments(index.pages, index.sections));
  return {
    titles: (query) => Effect.sync(() => stages.titles(query)),
    fullText: (query) => Effect.sync(() => stages.fullText(query)),
    ranked: (query) => Effect.sync(() => stages.ranked(query)),
  };
};

/** The index over the Content service's pages. */
const fromContent = Effect.gen(function* () {
  const content = yield* Content;
  const pages = yield* content.pages();
  const sections = yield* content.sections();
  return serviceOver({ pages, sections });
});

export class SearchIndex extends Context.Service<SearchIndex, SearchIndexService>()(
  "docs/services/SearchIndex",
) {
  /** The index over `index`'s pages, built now. */
  static readonly make = (index: Pick<ContentIndex, "pages" | "sections">): SearchIndexService =>
    serviceOver(index);

  /** The index over the Content service's pages, built once, when the layer is built. */
  static readonly layer = Layer.effect(SearchIndex)(fromContent);

  /**
   * The index of `layer`, with its second stage held while the SearchGate is closed (the tests'
   * SearchIndex: the browser tests close it through /__search-gate, with DOCS_PROBE=1).
   */
  static readonly gated = Layer.effect(SearchIndex)(
    Effect.gen(function* () {
      const gate = yield* SearchGate;
      const index = yield* fromContent;
      return {
        ...index,
        fullText: (query) => gate.pass.pipe(Effect.andThen(index.fullText(query))),
      };
    }),
  );
}
