import { Kind } from "../graphql/ast.ts";
import type { DocumentNode } from "../graphql/ast.ts";
import type { DiagnosticsWithoutLocationResult } from "./utils/DiagnosticError.ts";
import { concatResults, ResultPipe } from "./utils/Result.ts";
import * as ts from "#typescript";
import { type ExtractionSnapshot } from "./Extractor.ts";
import { TypeContext } from "./TypeContext.ts";
import type { ParsedCommandLineGrats } from "./config/config.ts";
import { validateTypenames } from "./validations/validateTypenames.ts";
import { extractSnapshotsFromProgram } from "./transforms/snapshotsFromProgram.ts";
import { validateMergedInterfaces } from "./validations/validateMergedInterfaces.ts";
import { addInterfaceFields } from "./transforms/addInterfaceFields.ts";
import { filterNonGqlInterfaces } from "./transforms/filterNonGqlInterfaces.ts";
import { validateFields } from "./validations/validateFields.ts";
import { applyDefaultNullability } from "./transforms/applyDefaultNullability.ts";
import { mergeDefinitions } from "./transforms/mergeDefinitions.ts";
import { sortSchemaAst } from "./transforms/sortSchemaAst.ts";
import { validateDuplicateContextOrInfo } from "./validations/validateDuplicateContextOrInfo.ts";
import { validateSemanticNullability } from "./validations/validateSemanticNullability.ts";
import { resolveTypes } from "./transforms/resolveTypes.ts";
import { resolveResolverParams } from "./transforms/resolveResolverParams.ts";
import { customSpecValidations } from "./validations/customSpecValidations.ts";
import { makeResolverSignature } from "./transforms/makeResolverSignature.ts";
import { type Metadata } from "./metadata.ts";
import { validateSpec } from "./validations/validateSpec.ts";
import { coerceDefaultEnumValues } from "./transforms/coerceDefaultEnumValues.ts";

export type SchemaAndDoc = {
  doc: DocumentNode;
  resolvers: Metadata;
};

// Construct a schema, using GraphQL schema language
// Exported for tests that want to intercept diagnostic errors.
export function buildSchemaAndDocResult(
  options: ParsedCommandLineGrats,
): DiagnosticsWithoutLocationResult<SchemaAndDoc> {
  // https://stackoverflow.com/a/66604532/1263117
  const compilerHost = ts.createCompilerHost(
    options.options,
    /* setParentNodes this is needed for finding jsDocs */
    true,
  );

  return buildSchemaAndDocResultWithHost(options, compilerHost);
}

export function buildSchemaAndDocResultWithHost(
  options: ParsedCommandLineGrats,
  compilerHost: ts.CompilerHost,
): DiagnosticsWithoutLocationResult<SchemaAndDoc> {
  const program = ts.createProgram(
    options.fileNames,
    options.options,
    compilerHost,
  );
  return extractSchemaAndDoc(options, program);
}

function extractSchemaAndDoc(
  options: ParsedCommandLineGrats,
  program: ts.Program,
): DiagnosticsWithoutLocationResult<SchemaAndDoc> {
  return new ResultPipe(extractSnapshotsFromProgram(program, options))
    .map((snapshots) => combineSnapshots(snapshots))
    .andThen((snapshot) => {
      const { typesWithTypename } = snapshot;
      const config = options.raw.grats;
      const checker = program.getTypeChecker();
      const ctxResult = TypeContext.fromSnapshot(checker, snapshot);
      if (ctxResult.kind === "ERROR") {
        return ctxResult;
      }
      const ctx = ctxResult.value;

      // Collect validation errors
      const validationResult = concatResults(
        validateMergedInterfaces(checker, snapshot.interfaceDeclarations),
        validateDuplicateContextOrInfo(
          snapshot.nameDefinitions.values(),
          config.libraryImport,
        ),
      );

      return new ResultPipe(validationResult)
        // Filter out any `implements` clauses that are not GraphQL interfaces.
        .map(() => filterNonGqlInterfaces(ctx, snapshot.definitions))
        // Determine which positional resolver arguments: GraphQL arguments,
        // context, derived context, or info.
        .andThen((definitions) => resolveResolverParams(ctx, definitions))
        // Follow TypeScript type references to determine the GraphQL types
        // being referenced.
        .andThen((definitions) => resolveTypes(ctx, definitions))
        // Convert string literals used as default values for enums into GraphQL
        // enums where appropriate.
        .map((definitions) => coerceDefaultEnumValues(definitions))
        // If you define a field on an interface using the functional style, we
        // need to add that field to each concrete type as well. This must be
        // done after all types are created, but before we validate the schema.
        .andThen((definitions) => addInterfaceFields(ctx, definitions))
        // Convert the definitions into a DocumentNode
        .map((definitions) => ({ kind: Kind.DOCUMENT, definitions }) as const)
        .andThen((doc) => validateFields(doc))
        // Apply default nullability to fields and arguments, and detect any misuse of
        // `@killsParentOnException`.
        .andThen((doc) => applyDefaultNullability(doc, config))
        .map(mergeDefinitions)
        // Perform custom validations that reimplement spec validation rules
        // with more tailored error messages.
        .andThen((doc) => customSpecValidations(doc))
        // Sort the definitions in the document to ensure a stable output.
        .map((doc) => sortSchemaAst(doc))
        // Validate the schema with regards to the GraphQL spec.
        .andThen((doc) => validateSpec(doc))
        // Ensure that every type which implements an interface or is a member of a
        // union has a __typename field.
        .andThen((doc) => validateTypenames(doc, typesWithTypename))
        // Validate that semantic nullability directives are not in conflict
        // with type nullability.
        .andThen((doc) => validateSemanticNullability(doc, config))
        .map((doc) => ({ doc, resolvers: makeResolverSignature(doc) }))
        .result();
    })
    .result();
}

// Given a list of snapshots, merge them into a single snapshot.
function combineSnapshots(snapshots: ExtractionSnapshot[]): ExtractionSnapshot {
  const result: ExtractionSnapshot = {
    definitions: [],
    nameDefinitions: new Map(),
    implicitNameDefinitions: new Map(),
    unresolvedNames: new Map(),
    typesWithTypename: new Set(),
    interfaceDeclarations: [],
  };

  for (const snapshot of snapshots) {
    for (const definition of snapshot.definitions) {
      result.definitions.push(definition);
    }

    for (const [node, definition] of snapshot.nameDefinitions) {
      result.nameDefinitions.set(node, definition);
    }

    for (const [node, typeName] of snapshot.unresolvedNames) {
      result.unresolvedNames.set(node, typeName);
    }

    for (const [node, definition] of snapshot.implicitNameDefinitions) {
      result.implicitNameDefinitions.set(node, definition);
    }

    for (const typeName of snapshot.typesWithTypename) {
      result.typesWithTypename.add(typeName);
    }

    for (const interfaceDeclaration of snapshot.interfaceDeclarations) {
      result.interfaceDeclarations.push(interfaceDeclaration);
    }
  }

  return result;
}
