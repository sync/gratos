import * as ts from "#typescript";
import { Kind } from "../../graphql/ast.ts";
import type { DocumentNode } from "../../graphql/ast.ts";
import { possibleTypes } from "../possibleTypes.ts";
import {
  type DiagnosticsWithoutLocationResult,
  gqlErr,
  gqlRelated,
} from "../utils/DiagnosticError.ts";
import { err, ok } from "../utils/Result.ts";
import * as E from "../Errors.ts";

/**
 * Ensure that every type which implements an interface or is a member of a
 * union has a __typename field.
 */
export function validateTypenames(
  doc: DocumentNode,
  hasTypename: Set<string>,
): DiagnosticsWithoutLocationResult<DocumentNode> {
  const errors: ts.Diagnostic[] = [];
  for (const type of doc.definitions) {
    if (
      type.kind !== Kind.INTERFACE_TYPE_DEFINITION &&
      type.kind !== Kind.UNION_TYPE_DEFINITION
    ) {
      continue;
    }
    const isInterface = type.kind === Kind.INTERFACE_TYPE_DEFINITION;
    const typeName = type.name.value;
    for (const implementor of possibleTypes(doc, type)) {
      const name = implementor.name.value;
      // Synthesized type cannot guarantee that they have the correct __typename field, so we
      // prevent their use in interfaces and unions.
      if (implementor.wasSynthesized) {
        const message = isInterface
          ? E.genericTypeImplementsInterface()
          : E.genericTypeUsedAsUnionMember();
        errors.push(gqlErr(implementor.name, message));
      } else if (!hasTypename.has(name) && implementor.exported == null) {
        const message = isInterface
          ? E.concreteTypenameImplementingInterfaceCannotBeResolved(name, typeName)
          : E.concreteTypenameInUnionCannotBeResolved(name, typeName);
        errors.push(
          gqlErr(implementor.name, message, [
            gqlRelated(type.name, `${typeName} is defined here:`),
          ]),
        );
      }
    }
  }
  if (errors.length > 0) {
    return err(errors);
  }
  return ok(doc);
}
