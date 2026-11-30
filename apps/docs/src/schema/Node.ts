// Relay's Node convention, written by hand: every record has a global id (its type name and its
// own key, base64url-encoded), and Query.node(id:) refetches any of them.
import type { ID } from "gratos";
import { Effect } from "effect";

import { Content } from "../services/Content.ts";
import { InvalidId } from "../services/errors.ts";
import type { AppError } from "../services/errors.ts";
import { Pages } from "../services/Pages.ts";
import { ChangelogEntry } from "./ChangelogEntry.ts";
import { CodeSample } from "./CodeSample.ts";
import { DemoPage } from "./Demo.ts";
import { Heading } from "./Heading.ts";
import { NavSection } from "./NavSection.ts";
import { Page } from "./Page.ts";

/**
 * An object with a global id.
 * @gqlInterface Node
 */
export interface GqlNode {
  /**
   * The record's global id, the same for every query that reaches it. Non-null, as the Global
   * Object Identification spec requires.
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
}

/** The global id of the record `key` of `type`. */
export const toGlobalId = (type: string, key: string): ID =>
  Buffer.from(`${type}:${key}`, "utf8").toString("base64url");

/** The type and key a global id names, or undefined when it is not one. */
export const fromGlobalId = (id: string): { type: string; key: string } | undefined => {
  const decoded = Buffer.from(id, "base64url").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon <= 0 || toGlobalId(decoded.slice(0, colon), decoded.slice(colon + 1)) !== id) {
    return undefined;
  }
  return { type: decoded.slice(0, colon), key: decoded.slice(colon + 1) };
};

/** The record a global id names, or undefined when there is none. */
const lookup = (
  type: string,
  key: string,
): Effect.Effect<GqlNode | undefined, never, Content | Pages> =>
  Effect.gen(function* () {
    const content = yield* Content;
    switch (type) {
      case "Page": {
        const row = yield* content.page(key);
        return row === undefined ? undefined : new Page(row);
      }
      case "Heading": {
        const hash = key.lastIndexOf("#");
        const row = yield* content.page(key.slice(0, hash));
        const heading = row?.headings.find((candidate) => candidate.anchor === key.slice(hash + 1));
        return row === undefined || heading === undefined || hash <= 0
          ? undefined
          : new Heading(row.slug, heading);
      }
      case "NavSection": {
        const row = yield* content.section(key);
        return row === undefined ? undefined : new NavSection(row);
      }
      case "CodeSample": {
        const row = yield* content.sample(key);
        return row === undefined ? undefined : new CodeSample(row);
      }
      case "ChangelogEntry": {
        const row = yield* content.entry(key);
        return row === undefined ? undefined : new ChangelogEntry(row);
      }
      case "DemoPage": {
        const pages = yield* Pages;
        const row = yield* pages.bySlug(key);
        return row === undefined ? undefined : new DemoPage(row);
      }
      default:
        return undefined;
    }
  });

/** Any record, by its global id. @gqlQueryField */
export function node(id: ID): Effect.Effect<GqlNode, AppError, Content | Pages> {
  return Effect.gen(function* () {
    const parsed = fromGlobalId(id);
    const found = parsed === undefined ? undefined : yield* lookup(parsed.type, parsed.key);
    if (found === undefined) {
      return yield* new InvalidId({ id });
    }
    return found;
  });
}
