// trustedDocuments() (docs/plan.html D1): the server runs only the documents the app's compiler
// produced. It is given a map of id to document text, the shape relay-compiler's persist step
// writes (`persistConfig.file`), and:
// - in onReady, validates every entry against the schema the server is about to serve, with the
//   server's own rules (incremental()'s directives and NoIncrementalMutationsRule included): one
//   that fails refuses the schema, so a stale map never reaches a request;
// - in onParams, turns a known top-level `documentId` into its query, refuses an unknown one with
//   PERSISTED_DOCUMENT_NOT_FOUND, and refuses a request that sends no `documentId` (a query as
//   text) with PERSISTED_DOCUMENT_REQUIRED, both as a 400 GraphQL error, before any executor runs;
// - in onExecute, refuses a document that is not one of the map's texts (a later onParams hook
//   that replaced the query), so the guarantee does not depend on the plugin's place in the list.
// It has no per-route exception: a route that takes text queries (a playground) is a second
// createServer without the plugin.
import { GraphQLError, parse, validate } from "graphql";

import type { Plugin } from "../core/types.ts";

export interface TrustedDocumentsOptions {
  /**
   * The trusted documents: id to document text, as relay-compiler's persist step writes them
   * (`persistConfig.file`), or as a Map. Read once, when the plugin is made.
   */
  readonly documents: Readonly<Record<string, string>> | ReadonlyMap<string, string>;
}

/** The refusal of a `documentId` the map does not hold (an old client after a deploy, say). */
const notFound = (): GraphQLError =>
  new GraphQLError("No persisted document has this documentId.", {
    extensions: { code: "PERSISTED_DOCUMENT_NOT_FOUND" },
  });

/** The refusal of a document sent as text, or of a request with no document at all. */
const required = (): GraphQLError =>
  new GraphQLError("This server runs persisted documents only: send a documentId.", {
    extensions: { code: "PERSISTED_DOCUMENT_REQUIRED" },
  });

/** A Map from any realm (what `instanceof` would miss). */
const isMap = (
  documents: TrustedDocumentsOptions["documents"],
): documents is ReadonlyMap<string, string> =>
  Object.prototype.toString.call(documents) === "[object Map]";

/** The map as a Map, checked: every id and every text a string. */
const documentsOf = (
  documents: TrustedDocumentsOptions["documents"],
): ReadonlyMap<string, string> => {
  // Object.entries reads own keys only, so an id such as "__proto__" or "constructor" is just
  // an id, never a member of Object.prototype.
  const entries: ReadonlyArray<readonly [unknown, unknown]> = isMap(documents)
    ? [...documents]
    : Object.entries(documents);
  const map = new Map<string, string>();
  for (const [id, text] of entries) {
    if (typeof id !== "string" || typeof text !== "string") {
      throw new TypeError(
        `gratos-server: trustedDocuments() takes a map of id to document text; the entry ${String(id)} is not.`,
      );
    }
    map.set(id, text);
  }
  return map;
};

export const trustedDocuments = (options: TrustedDocumentsOptions): Plugin => {
  const documents = documentsOf(options.documents);
  const texts = new Set(documents.values());
  return {
    name: "trustedDocuments",
    onReady: ({ schema, validationRules }) => {
      const failures: Array<string> = [];
      for (const [id, text] of documents) {
        try {
          const errors = validate(schema, parse(text), validationRules);
          if (errors.length > 0) {
            failures.push(`${id}: ${errors.map((error) => error.message).join(" ")}`);
          }
        } catch (error) {
          failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (failures.length > 0) {
        throw new Error(
          `gratos-server: trustedDocuments(): ${failures.length} persisted document(s) do not validate against the schema.\n${failures.join("\n")}`,
        );
      }
      return undefined;
    },
    onParams: (params) => {
      if (params.documentId === undefined) {
        throw required();
      }
      const query = documents.get(params.documentId);
      if (query === undefined) {
        throw notFound();
      }
      return { ...params, query };
    },
    onExecute: ({ document }) => {
      // The core parses with locations: `loc.source.body` is the text it validated.
      const text = document.loc?.source.body;
      if (text === undefined || !texts.has(text)) {
        throw required();
      }
      return undefined;
    },
  };
};
