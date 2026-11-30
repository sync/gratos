// The trusted documents the docs server runs (docs/plan.html D1): the map relay-compiler's persist
// step writes (src/generated/persisted-documents.json, id to text), read once at startup and
// checked to be that shape. The server validates every entry against its schema at startup
// (trustedDocuments()'s onReady), so a stale map stops the host before it serves anything.
import { readFileSync } from "node:fs";

import { Schema } from "effect";

const file = new URL("../generated/persisted-documents.json", import.meta.url);

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);

/** The persisted documents, id to text: the generated map, or the one at `path`. */
export const persistedDocuments = (path?: string): Readonly<Record<string, string>> =>
  decode(readFileSync(path ?? file, "utf8"));
