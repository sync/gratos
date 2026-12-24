// trustedDocuments() (docs/plan.html D1): the server runs only the documents the app's compiler
// produced. It is given a map of id to document text, the shape relay-compiler's persist step
// writes (`persistConfig.file`), and:
// - in onReady, validates every entry against the schema the server is about to serve, with the
//   server's own rules (incremental()'s directives and NoIncrementalMutationsRule included): one
//   that fails refuses the schema, so a stale map never reaches a request;
// - in onParams, turns a known top-level `documentId` into its query, refuses an unknown one with
//   PERSISTED_DOCUMENT_NOT_FOUND, and refuses a request that sends no `documentId` (a query as
//   text) with PERSISTED_DOCUMENT_REQUIRED, both as a 400 GraphQL error, before anything executes;
// - in onExecute, refuses a document that is not one of the map's texts (a later onParams hook
//   that replaced the query), so the guarantee does not depend on the plugin's place in the list.
// It has no per-route exception: a route that takes text queries (a playground) is a second
// createServer without the plugin.
import type { Plugin } from "../core/types.ts";
import { GqlError } from "../engine/errors.ts";

export interface TrustedDocumentsOptions {
  /**
   * The trusted documents: id to document text, as relay-compiler's persist step writes them
   * (`persistConfig.file`). Read once, when the plugin is made.
   */
  readonly documents: Readonly<Record<string, string>>;
}

/** The refusal of a `documentId` the map does not hold (an old client after a deploy, say). */
const notFound = (): GqlError =>
  new GqlError("No persisted document has this documentId.", {
    extensions: { code: "PERSISTED_DOCUMENT_NOT_FOUND" },
  });

/** The refusal of a document sent as text, or of a request with no document at all. */
const required = (): GqlError =>
  new GqlError("This server runs persisted documents only: send a documentId.", {
    extensions: { code: "PERSISTED_DOCUMENT_REQUIRED" },
  });

/** The map as a Map, checked: every text a string. */
const documentsOf = (
  documents: TrustedDocumentsOptions["documents"],
): ReadonlyMap<string, string> => {
  // Object.entries reads own keys only, so an id such as "__proto__" or "constructor" is just
  // an id, never a member of Object.prototype.
  const map = new Map<string, string>();
  for (const [id, text] of Object.entries(documents)) {
    if (typeof text !== "string") {
      throw new TypeError(
        `gratos-server: trustedDocuments() takes a map of id to document text; the entry ${id} is not.`,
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
    onReady: ({ validate }) => {
      const failures: Array<string> = [];
      for (const [id, text] of documents) {
        const errors = validate(text);
        if (errors.length > 0) {
          failures.push(`${id}: ${errors.map((error) => error.message).join(" ")}`);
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
    onExecute: ({ query }) => {
      if (!texts.has(query)) {
        throw required();
      }
      return undefined;
    },
  };
};
