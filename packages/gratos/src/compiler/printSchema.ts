import { isBuiltInScalar, Kind } from "../graphql/ast.ts";
import type { DocumentNode } from "../graphql/ast.ts";
import { print } from "../graphql/print.ts";
import type { GratsConfig } from "./config/config.ts";
import { codegen } from "./codegen/schemaCodegen.ts";
import type { Metadata } from "./metadata.ts";
import { codegenEnums } from "./codegen/enumCodegen.ts";

/**
 * Prints code for a TypeScript module that exports `getSchema()`, which returns a `GratosSchema`.
 * Includes the user-defined (or default) header comment if provided.
 */
export function printExecutableSchema(
  doc: DocumentNode,
  resolvers: Metadata,
  config: GratsConfig,
  destination: string,
): string {
  const typeDefs = printGratsSDL(doc, { ...config, schemaHeader: null });
  const code = codegen(doc, typeDefs, resolvers, config, destination);
  return applyTypeScriptHeader(config, code);
}

export function applyTypeScriptHeader(config: GratsConfig, code: string): string {
  return formatHeader(config.tsSchemaHeader, code);
}

/** Leaves out the definitions of the built-in scalars: a schema refers to them undefined. */
export function withoutBuiltInScalars(doc: DocumentNode): DocumentNode {
  const definitions = doc.definitions.filter(
    (node) => node.kind !== Kind.SCALAR_TYPE_DEFINITION || !isBuiltInScalar(node.name.value),
  );
  return { ...doc, definitions };
}

export function printGratsSDL(doc: DocumentNode, config: GratsConfig): string {
  return applySDLHeader(config, print(withoutBuiltInScalars(doc))) + "\n";
}

export function applySDLHeader(config: GratsConfig, sdl: string): string {
  return formatHeader(config.schemaHeader, sdl);
}

/**
 * Prints TypeScript code for a module that exports all enums.
 * Includes the user-defined (or default) header comment if provided.
 */
export function printEnumsModule(
  doc: DocumentNode,
  config: GratsConfig,
  destination: string,
): string {
  const code = codegenEnums(doc, config, destination);
  return formatHeader(config.tsClientEnumsHeader, code);
}

function formatHeader(header: string | null, code: string): string {
  if (header !== null) {
    return `${header}\n\n${code}`;
  }
  return code;
}
