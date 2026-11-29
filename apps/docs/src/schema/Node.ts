// Relay's Node convention, written by hand: every record has a global id (its type name and its
// own key, base64url-encoded), and Query.node(id:) refetches any of them.
import type { ID } from "gratos";
import { Effect } from "effect";

import { InvalidId } from "../services/errors.ts";
import type { AppError } from "../services/errors.ts";
import { Pages } from "../services/Pages.ts";
import { Page } from "./Page.ts";

/**
 * An object with a global id.
 * @gqlInterface Node
 */
export interface GqlNode {
  /**
   * The record's global id, the same for every query that reaches it.
   * @gqlField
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

/** Any record, by its global id. @gqlQueryField */
export function node(id: ID): Effect.Effect<GqlNode, AppError, Pages> {
  return Effect.gen(function* () {
    const parsed = fromGlobalId(id);
    if (parsed?.type === "Page") {
      const pages = yield* Pages;
      const row = yield* pages.bySlug(parsed.key);
      if (row !== undefined) {
        return new Page(row);
      }
    }
    return yield* new InvalidId({ id });
  });
}
