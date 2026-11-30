// A page of the documentation, read from the content index through the Content service. Its
// body is HTML rendered at build time (scripts/content.ts), so a resolver only looks records up.
// The related pages and the resolver behind the page are the two panels the page route defers.
import type { ID, Int } from "gratos";
import { Effect } from "effect";

import { Content } from "../services/Content.ts";
import type { PageRow } from "../services/Content.ts";
import { MissingRecord } from "../services/errors.ts";
import type { AppError } from "../services/errors.ts";
import { CodeSample } from "./CodeSample.ts";
import { connectionOf } from "./Connection.ts";
import type { Connection } from "./Connection.ts";
import { Heading } from "./Heading.ts";
import { NavSection } from "./NavSection.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";

/** A page of the documentation. @gqlType */
export class Page implements GqlNode {
  __typename = "Page" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** Its URL segment, under /docs/. @gqlField */
  readonly slug: string;
  /** @gqlField */
  readonly title: string;
  /** Its first paragraph, as text. @gqlField */
  readonly description: string;
  /** Its body as HTML, every code block highlighted (its h1 is the title). @gqlField */
  readonly html: string;
  private readonly row: PageRow;

  constructor(row: PageRow) {
    this.id = toGlobalId("Page", row.slug);
    this.slug = row.slug;
    this.title = row.title;
    this.description = row.description;
    this.html = row.html;
    this.row = row;
  }

  /** Its h2 and h3 headings, in order: the page's "On this page". @gqlField */
  headings(): ReadonlyArray<Heading> {
    return this.row.headings.map((heading) => new Heading(this.row.slug, heading));
  }

  /** The sidebar section it belongs to. @gqlField */
  section(): Effect.Effect<NavSection, AppError, Content> {
    const { section } = this.row;
    return Effect.gen(function* () {
      const content = yield* Content;
      const row = yield* content.section(section);
      if (row === undefined) {
        return yield* new MissingRecord({ what: `section ${section}` });
      }
      return new NavSection(row);
    });
  }

  /** The page before it in the sidebar; null for the first. @gqlField */
  previous(): Effect.Effect<Page | null, never, Content> {
    return pageOrNull(this.row.previous);
  }

  /** The page after it in the sidebar; null for the last. @gqlField */
  next(): Effect.Effect<Page | null, never, Content> {
    return pageOrNull(this.row.next);
  }

  /** The code samples it shows, in order. @gqlField */
  samples(): Effect.Effect<ReadonlyArray<CodeSample>, AppError, Content> {
    const { samples } = this.row;
    return Effect.gen(function* () {
      const content = yield* Content;
      const found: Array<CodeSample> = [];
      for (const id of samples) {
        const row = yield* content.sample(id);
        if (row === undefined) {
          return yield* new MissingRecord({ what: `sample ${id}` });
        }
        found.push(new CodeSample(row));
      }
      return found;
    });
  }

  /** The other pages, most related first. @gqlField */
  related(
    first?: Int | null,
    after?: string | null,
  ): Effect.Effect<Connection<Page>, AppError, Content> {
    const { related } = this.row;
    return Effect.gen(function* () {
      const content = yield* Content;
      const pages: Array<PageRow> = [];
      for (const slug of related) {
        const row = yield* content.page(slug);
        if (row !== undefined) {
          pages.push(row);
        }
      }
      return yield* connectionOf(pages, (row) => new Page(row), { first, after });
    });
  }

  /** The resolver that serves this page (Query.page, in this file), and its schema. @gqlField */
  resolver(): Effect.Effect<CodeSample, AppError, Content> {
    return Effect.gen(function* () {
      const content = yield* Content;
      const id = yield* content.resolver();
      const row = yield* content.sample(id);
      if (row === undefined) {
        return yield* new MissingRecord({ what: `sample ${id}` });
      }
      return new CodeSample(row);
    });
  }
}

const pageOrNull = (slug: string | null): Effect.Effect<Page | null, never, Content> =>
  Effect.gen(function* () {
    if (slug === null) {
      return null;
    }
    const content = yield* Content;
    const row = yield* content.page(slug);
    return row === undefined ? null : new Page(row);
  });

/** One page, by its slug; null when there is none. @gqlQueryField */
export function page(slug: string): Effect.Effect<Page | null, never, Content> {
  return pageOrNull(slug);
}

/** Every page, in sidebar order. @gqlQueryField */
export function pages(
  first?: Int | null,
  after?: string | null,
): Effect.Effect<Connection<Page>, AppError, Content> {
  return Effect.gen(function* () {
    const content = yield* Content;
    const rows = yield* content.pages();
    return yield* connectionOf(rows, (row) => new Page(row), { first, after });
  });
}
