// A heading of a page: an entry of its "On this page", and an anchor other pages link to.
import type { ID, Int } from "gratos";
import { Effect } from "effect";

import { Content } from "../services/Content.ts";
import type { HeadingRow } from "../services/Content.ts";
import { MissingRecord } from "../services/errors.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";
import { Page } from "./Page.ts";

/** The key of a heading in its global id: `<page slug>#<anchor>`. */
export const headingKey = (slug: string, anchor: string): string => `${slug}#${anchor}`;

/** An h2 or h3 of a page. @gqlType */
export class Heading implements GqlNode {
  __typename = "Heading" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** 2 for an h2, 3 for an h3. @gqlField */
  readonly depth: Int;
  /** Its text. @gqlField */
  readonly text: string;
  /** The id of its element: the page's URL plus `#anchor` links to it. @gqlField */
  readonly anchor: string;
  private readonly slug: string;

  constructor(slug: string, row: HeadingRow) {
    this.id = toGlobalId("Heading", headingKey(slug, row.anchor));
    this.depth = row.depth;
    this.text = row.text;
    this.anchor = row.anchor;
    this.slug = slug;
  }

  /** The page it is on. @gqlField */
  page(): Effect.Effect<Page, MissingRecord, Content> {
    const { slug } = this;
    return Effect.gen(function* () {
      const content = yield* Content;
      const row = yield* content.page(slug);
      if (row === undefined) {
        return yield* new MissingRecord({ what: `page ${slug}` });
      }
      return new Page(row);
    });
  }
}
