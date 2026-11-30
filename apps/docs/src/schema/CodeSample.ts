// A code sample of the documentation: a TypeScript file and the GraphQL schema the gratos CLI
// generates from it, highlighted at build time (scripts/content.ts).
import type { ID } from "gratos";

import type { SampleRow } from "../services/Content.ts";
import type { GqlNode } from "./Node.ts";
import { toGlobalId } from "./Node.ts";

/** TypeScript, and the GraphQL schema Gratos generates from it. @gqlType */
export class CodeSample implements GqlNode {
  __typename = "CodeSample" as const;
  /**
   * @gqlField
   * @killsParentOnException
   */
  readonly id: ID;
  /** The TypeScript file, from the repository's root. @gqlField */
  readonly file: string;
  /** The TypeScript source. @gqlField */
  readonly typescript: string;
  /** The TypeScript source, highlighted. @gqlField */
  readonly typescriptHtml: string;
  /** The generated schema's file, from the repository's root. @gqlField */
  readonly sdlFile: string;
  /** The GraphQL schema the gratos CLI generates. @gqlField */
  readonly sdl: string;
  /** The GraphQL schema, highlighted. @gqlField */
  readonly sdlHtml: string;

  constructor(row: SampleRow) {
    this.id = toGlobalId("CodeSample", row.id);
    this.file = row.file;
    this.typescript = row.typescript;
    this.typescriptHtml = row.typescriptHtml;
    this.sdlFile = row.sdlFile;
    this.sdl = row.sdl;
    this.sdlHtml = row.sdlHtml;
  }
}
