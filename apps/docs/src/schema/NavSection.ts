// The sidebar: its sections, in order (content/nav.json), each with its pages as a connection.
import type { ID, Int } from "gratos";
import { Effect } from "effect";

import { Content } from "../services/Content.ts";
import type { PageRow, SectionRow } from "../services/Content.ts";
import type { AppError } from "../services/errors.ts";
import { connectionOf } from "./Connection.ts";
import type { Connection } from "./Connection.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";
import { Page } from "./Page.ts";

/** A group of pages in the sidebar. @gqlType */
export class NavSection implements GqlNode {
  __typename = "NavSection" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** @gqlField */
  readonly slug: string;
  /** @gqlField */
  readonly title: string;
  private readonly row: SectionRow;

  constructor(row: SectionRow) {
    this.id = toGlobalId("NavSection", row.slug);
    this.slug = row.slug;
    this.title = row.title;
    this.row = row;
  }

  /** Its pages, in order. @gqlField */
  pages(
    first?: Int | null,
    after?: string | null,
  ): Effect.Effect<Connection<Page>, AppError, Content> {
    const slugs = this.row.pages;
    return Effect.gen(function* () {
      const content = yield* Content;
      const rows: Array<PageRow> = [];
      for (const slug of slugs) {
        const row = yield* content.page(slug);
        if (row !== undefined) {
          rows.push(row);
        }
      }
      return yield* connectionOf(rows, (row) => new Page(row), { first, after });
    });
  }
}

/** The sidebar's sections, in order. @gqlQueryField */
export function navigation(): Effect.Effect<ReadonlyArray<NavSection>, never, Content> {
  return Effect.gen(function* () {
    const content = yield* Content;
    const sections = yield* content.sections();
    return sections.map((row) => new NavSection(row));
  });
}
