// Gratos' codegen rules (called from src/compiler/codegen/):
//
// - Every method field gets an explicit `resolve`, so a schema never relies on the engine's
//   default resolver calling a function-valued property.
// - A field backed by a same-name `Effect.Effect` property or getter gets an explicit `resolve`
//   (`return source.name;`) so the Effect layer wraps it to run the Effect.
import type { GraphQLField } from "graphql";

import "../fieldExtensions.ts";

/**
 * Whether a method field's explicit resolve calls the method with `?.`: the method is optional,
 * so a valid source may omit it.
 */
export const optionalMethodCall = (field: GraphQLField<unknown, unknown> | undefined): boolean =>
  field?.astNode?.optionalMethod === true;

/** Effect fields need an explicit resolve, which the Effect layer wraps. */
export const isEffectField = (field: GraphQLField<unknown, unknown> | undefined): boolean =>
  field?.astNode?.returnsEffect === true;
