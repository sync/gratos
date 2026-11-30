import type { ID } from "gratos";
import { Effect, Schema } from "effect";

/**
 * An object with a global id.
 * @gqlInterface Node
 */
export interface GqlNode {
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
}

/** @gqlType */
export class Author implements GqlNode {
  __typename = "Author" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** @gqlField */
  readonly name: string;

  constructor(key: string, name: string) {
    this.id = toGlobalId("Author", key);
    this.name = name;
  }
}

/** A global id: the type's name and the record's own key, base64url-encoded. */
export const toGlobalId = (type: string, key: string): ID =>
  Buffer.from(`${type}:${key}`, "utf8").toString("base64url");

export class InvalidId extends Schema.TaggedError<InvalidId>()("InvalidId", {
  id: Schema.String,
}) {}

const AUTHORS = new Map([["ada", "Ada Lovelace"]]);

/** Any record, by its global id. @gqlQueryField */
export function node(id: ID): Effect.Effect<GqlNode, InvalidId> {
  return Effect.gen(function* () {
    const [type, key] = Buffer.from(id, "base64url").toString("utf8").split(":");
    const name = key === undefined ? undefined : AUTHORS.get(key);
    if (type !== "Author" || key === undefined || name === undefined) {
      return yield* new InvalidId({ id });
    }
    return new Author(key, name);
  });
}
