// The compiler makes its nodes from TypeScript only. A test writes them as SDL, which graphql-js
// parses: its nodes have the shapes of the compiler's (src/graphql/ast.ts), without the metadata.
import { parse } from "graphql";

import type { DocumentNode } from "../../src/graphql/ast.ts";

const isDocument = (node: object): node is DocumentNode =>
  "kind" in node && node.kind === "Document";

export const parseSdl = (sdl: string): DocumentNode => {
  const document: object = parse(sdl);
  if (!isDocument(document)) {
    throw new Error("Expected a document");
  }
  return document;
};
