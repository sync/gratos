// A documentation page, with one slow field (for @defer) and one list whose items arrive one by
// one (for @stream). D3 replaces the rows with the content index.
import type { ID, Int } from "gratos";
import { Effect } from "effect";

import { Pages } from "../services/Pages.ts";
import type { PageRow, SectionRow } from "../services/Pages.ts";
import { probed } from "../services/Probe.ts";
import type { Probe } from "../services/Probe.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";

/** A documentation page. @gqlType */
export class Page implements GqlNode {
  __typename = "Page" as const;
  /** @gqlField */
  readonly id: ID;
  /** Its URL segment, under /docs/. @gqlField */
  readonly slug: string;
  /** @gqlField */
  readonly title: string;
  /** Its text. @gqlField */
  readonly body: string;
  private readonly rows: ReadonlyArray<SectionRow>;

  constructor(row: PageRow) {
    this.id = toGlobalId("Page", row.slug);
    this.slug = row.slug;
    this.title = row.title;
    this.body = row.body;
    this.rows = row.sections;
  }

  /**
   * How long the page takes to read. Slow on purpose, so that a query can defer it: it takes
   * `delayMs` (default: the service's), at most 5 s.
   * @gqlField
   */
  readingTime(delayMs?: Int | null): Effect.Effect<string, never, Pages | Probe> {
    const words = this.body.split(/\s+/).length;
    return probed(
      "Page.readingTime",
      Effect.gen(function* () {
        const pages = yield* Pages;
        const delay = Math.min(Math.max(delayMs ?? pages.delays.slowMs, 0), 5000);
        yield* Effect.sleep(delay);
        return `${Math.max(1, Math.round(words / 200))} min read`;
      }),
    );
  }

  /**
   * The page's sections, in order. Each one's text takes a step longer than the one before, so
   * a query that streams the list sees each item arrive on its own.
   * @gqlField
   */
  sections(): ReadonlyArray<Section> {
    return this.rows.map((row, index) => new Section(this.slug, row, index));
  }
}

/** One section of a page. @gqlType */
export class Section {
  /** @gqlField */
  readonly heading: string;
  private readonly row: SectionRow;
  private readonly index: number;
  private readonly slug: string;

  constructor(slug: string, row: SectionRow, index: number) {
    this.slug = slug;
    this.heading = row.heading;
    this.row = row;
    this.index = index;
  }

  /** The section's text, (index + 1) steps after the list. @gqlField */
  text(): Effect.Effect<string, never, Pages | Probe> {
    const { row, index } = this;
    return probed(
      "Section.text",
      Effect.gen(function* () {
        const pages = yield* Pages;
        yield* Effect.sleep(pages.delays.stepMs * (index + 1));
        return row.text;
      }),
    );
  }

  /**
   * Where the section lives. Slow on purpose, to defer inside a streamed list: (index + 1)
   * detail steps.
   * @gqlField
   */
  detail(): Effect.Effect<string, never, Pages | Probe> {
    const { slug, index } = this;
    return probed(
      "Section.detail",
      Effect.gen(function* () {
        const pages = yield* Pages;
        yield* Effect.sleep(pages.delays.detailMs * (index + 1));
        return `/docs/${slug}#section-${index + 1}`;
      }),
    );
  }
}

/** One page, by its slug; null when there is none. @gqlQueryField */
export function page(slug: string): Effect.Effect<Page | null, never, Pages> {
  return Effect.gen(function* () {
    const pages = yield* Pages;
    const row = yield* pages.bySlug(slug);
    return row === undefined ? null : new Page(row);
  });
}

/** Every page, in sidebar order. @gqlQueryField */
export function pages(): Effect.Effect<Array<Page>, never, Pages> {
  return Effect.gen(function* () {
    const service = yield* Pages;
    const rows = yield* service.all;
    return rows.map((row) => new Page(row));
  });
}
