// The incremental-delivery demo (D0's page, at /demo/:slug): a page with one slow field (for
// @defer) and one list whose items arrive one by one (for @stream), over two hard-coded pages
// (src/services/Pages.ts). The documentation's own pages are Page (src/schema/Page.ts); this one
// is kept apart so its delays never slow them down.
import type { ID, Int } from "gratos";
import { Effect } from "effect";

import { Pages } from "../services/Pages.ts";
import type { PageRow, SectionRow } from "../services/Pages.ts";
import { probed } from "../services/Probe.ts";
import type { Probe } from "../services/Probe.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";

/** A page of the incremental-delivery demo. @gqlType */
export class DemoPage implements GqlNode {
  __typename = "DemoPage" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** Its URL segment, under /demo/. @gqlField */
  readonly slug: string;
  /** @gqlField */
  readonly title: string;
  /** Its text. @gqlField */
  readonly body: string;
  private readonly rows: ReadonlyArray<SectionRow>;

  constructor(row: PageRow) {
    this.id = toGlobalId("DemoPage", row.slug);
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
      "DemoPage.readingTime",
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
  sections(): ReadonlyArray<DemoSection> {
    return this.rows.map((row, index) => new DemoSection(this.slug, row, index));
  }
}

/** One section of a demo page. @gqlType */
export class DemoSection {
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
      "DemoSection.text",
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
      "DemoSection.detail",
      Effect.gen(function* () {
        const pages = yield* Pages;
        yield* Effect.sleep(pages.delays.detailMs * (index + 1));
        return `/demo/${slug}#section-${index + 1}`;
      }),
    );
  }
}

/** One demo page, by its slug; null when there is none. @gqlQueryField */
export function demoPage(slug: string): Effect.Effect<DemoPage | null, never, Pages> {
  return Effect.gen(function* () {
    const pages = yield* Pages;
    const row = yield* pages.bySlug(slug);
    return row === undefined ? null : new DemoPage(row);
  });
}
