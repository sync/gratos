// The changelog: one entry per release of each package, read from packages/gratos/CHANGELOG.md
// and packages/gratos-server/CHANGELOG.md at build time, newest first. The changelog route pages
// through it with @stream_connection, so each entry arrives on its own.
import type { ID, Int } from "gratos";
import { Effect } from "effect";

import { Content, entryKey } from "../services/Content.ts";
import type { ChangelogRow } from "../services/Content.ts";
import type { AppError } from "../services/errors.ts";
import { connectionOf } from "./Connection.ts";
import type { Connection } from "./Connection.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";

/** One release of one package. @gqlType */
export class ChangelogEntry implements GqlNode {
  __typename = "ChangelogEntry" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** The package: gratos or gratos-server. @gqlField */
  readonly package: string;
  /** @gqlField */
  readonly version: string;
  /** Its notes, as HTML. @gqlField */
  readonly html: string;

  constructor(row: ChangelogRow) {
    this.id = toGlobalId("ChangelogEntry", entryKey(row));
    this.package = row.package;
    this.version = row.version;
    this.html = row.html;
  }
}

/** Every release of both packages, newest first. @gqlQueryField */
export function changelog(
  first?: Int | null,
  after?: string | null,
): Effect.Effect<Connection<ChangelogEntry>, AppError, Content> {
  return Effect.gen(function* () {
    const content = yield* Content;
    const entries = yield* content.changelog();
    return yield* connectionOf(entries, (row) => new ChangelogEntry(row), { first, after });
  });
}
