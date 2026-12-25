import * as ts from "#typescript";
import { Kind } from "../../graphql/ast.ts";
import type {
  ConstDirectiveNode,
  DocumentNode,
  FieldDefinitionNode,
} from "../../graphql/ast.ts";
import {
  type DiagnosticsWithoutLocationResult,
  gqlErr,
  gqlRelated,
} from "../utils/DiagnosticError.ts";
import { err, ok } from "../utils/Result.ts";
import type { GratsConfig } from "../config/config.ts";
import { SEMANTIC_NON_NULL_DIRECTIVE } from "../publicDirectives.ts";
import { possibleTypes } from "../possibleTypes.ts";
import { wording } from "../wording.ts";

/**
 * Ensure that all semantically non-nullable fields on an interface are also
 * semantically non-nullable on all implementors.
 */
export function validateSemanticNullability(
  doc: DocumentNode,
  config: GratsConfig,
): DiagnosticsWithoutLocationResult<DocumentNode> {
  if (!config.strictSemanticNullability) {
    return ok(doc);
  }
  const errors: ts.Diagnostic[] = [];
  for (const interfaceType of doc.definitions) {
    if (interfaceType.kind !== Kind.INTERFACE_TYPE_DEFINITION) {
      continue;
    }
    const typeImplementors = possibleTypes(doc, interfaceType);

    // For every field on the interface...
    for (const interfaceField of interfaceType.fields ?? []) {
      if (interfaceField.type.kind === Kind.NON_NULL_TYPE) {
        // Type checking of non-null types is part of validateSpec. If this field is non-null,
        // then validation has already asserted that all implementors are non-null meaning no
        // "semantic" non-null types can be present.
        continue;
      }

      const interfaceSemanticNonNull = findSemanticNonNull(interfaceField);
      if (interfaceSemanticNonNull == null) {
        // It's fine for implementors to be more strict, since they are still
        // covariant with the less strict interface.
        continue;
      }

      for (const implementor of typeImplementors) {
        const implementorField = implementor.fields?.find(
          ({ name }) => name.value === interfaceField.name.value,
        );
        if (implementorField == null) {
          throw new Error(
            "Expected implementorField to be defined. We expected this to be caught by validateSpec. This is a bug in " + wording().name + ". Please report it.",
          );
        }
        const typeSemanticNonNull = findSemanticNonNull(implementorField);

        if (typeSemanticNonNull == null) {
          errors.push(
            gqlErr(
              interfaceSemanticNonNull,
              `Interface field \`${implementor.name.value}.${implementorField.name.value}\` expects a non-nullable type but \`${interfaceType.name.value}.${interfaceField.name.value}\` is nullable.`,
              [gqlRelated(implementorField.type, "Related location")],
            ),
          );
        }
      }
    }
  }
  if (errors.length > 0) {
    return err(errors);
  }
  return ok(doc);
}

function findSemanticNonNull(field: FieldDefinitionNode): ConstDirectiveNode | null {
  return (
    field.directives?.find(
      (d) => d.name.value === SEMANTIC_NON_NULL_DIRECTIVE,
    ) ?? null
  );
}
