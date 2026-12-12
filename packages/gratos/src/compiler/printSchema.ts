import type { DocumentNode, GraphQLSchema } from "graphql";
import { Kind, print, specifiedScalarTypes } from "graphql";
import type { GratsConfig } from "./config/config.ts";
import { codegen } from "./codegen/schemaCodegen.ts";
import type { Metadata } from "./metadata.ts";
import { resolverMapCodegen } from "./codegen/resolverMapCodegen.ts";
import { codegenEnums } from "./codegen/enumCodegen.ts";

/**
 * Prints code for a TypeScript module that exports a GraphQLSchema.
 * Includes the user-defined (or default) header comment if provided.
 */
export function printExecutableSchema(
  schema: GraphQLSchema,
  resolvers: Metadata,
  config: GratsConfig,
  destination: string,
): string {
  const code = config.EXPERIMENTAL__emitResolverMap
    ? resolverMapCodegen(schema, resolvers, config, destination)
    : codegen(schema, resolvers, config, destination);
  return applyTypeScriptHeader(config, code);
}

export function applyTypeScriptHeader(config: GratsConfig, code: string): string {
  return formatHeader(config.tsSchemaHeader, code);
}

export function applyTypeScriptEnumHeader(config: GratsConfig, code: string): string {
  return formatHeader(config.tsClientEnumsHeader, code);
}

/**
 * Prints SDL, potentially omitting directives depending upon the config.
 * Includes the user-defined (or default) header comment if provided.
 */
export function printGratsSDL(doc: DocumentNode, config: GratsConfig): string {
  const sdl = printSDLWithoutMetadata(doc);
  return applySDLHeader(config, sdl) + "\n";
}

export function applySDLHeader(config: GratsConfig, sdl: string): string {
  return formatHeader(config.schemaHeader, sdl);
}

/**
 * Prints TypeScript code for a module that exports all enums.
 * Includes the user-defined (or default) header comment if provided.
 */
export function printEnumsModule(
  schema: GraphQLSchema,
  config: GratsConfig,
  destination: string,
): string {
  const code = codegenEnums(schema, config, destination);
  return applyTypeScriptEnumHeader(config, code);
}

export function printSDLWithoutMetadata(doc: DocumentNode): string {
  const definitions = doc.definitions.filter(
    (node) =>
      node.kind !== Kind.SCALAR_TYPE_DEFINITION ||
      !specifiedScalarTypes.some((scalar) => scalar.name === node.name.value),
  );
  return print({ ...doc, definitions });
}

function formatHeader(header: string | null, code: string): string {
  if (header !== null) {
    return `${header}\n\n${code}`;
  }
  return code;
}
