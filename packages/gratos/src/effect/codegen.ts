// Gratos' codegen rules (called from src/upstream/codegen/):
//
// - Every method field gets an explicit `resolve`, because graphql-jit does not call
//   function-valued properties.
// - A field whose resolver takes a `GqlInfo` parameter gets `extensions: { gratos: { jit: false } }`,
//   for the server's jit() plugin.
// - A semantically non-null field whose resolver returns `Effect.Effect` gets
//   `extensions: { gratos: { semanticNonNull: true } }` instead of `assertNonNull`.
// - A field backed by a same-name `Effect.Effect` property or getter gets an explicit `resolve`
//   (`return source.name;`) so the Effect layer wraps it to run the Effect.
// - Directive annotations go in `extensions.gratos.directives` beside Gratos' markers.
import type { GraphQLField } from "graphql";

import type { ResolverDefinition } from "../upstream/metadata.ts";
import { SEMANTIC_NON_NULL_DIRECTIVE } from "../upstream/publicDirectives.ts";
import "./astExtensions.ts";

/**
 * Whether a method field's explicit resolve calls the method with `?.`: the method is optional,
 * so a valid source may omit it.
 */
export const optionalMethodCall = (field: GraphQLField<unknown, unknown> | undefined): boolean =>
  field?.astNode?.optionalMethod === true;

/**
 * Whether codegen must give a field an explicit resolve although its resolver signature is
 * graphql-js' default (a same-name property or getter): it returns `Effect.Effect`.
 */
export const alwaysResolveEffect = (field: GraphQLField<unknown, unknown> | undefined): boolean =>
  field?.astNode?.returnsEffect === true;

/**
 * Whether the field's semantic non-null check belongs to the Effect layer rather than to a
 * generated `assertNonNull` (its resolver returns `Effect.Effect`).
 *
 * Never for a subscription's per-event `resolve(payload)`: it receives each event, not the value
 * of an Effect, so it keeps `assertNonNull` whatever the source is annotated with.
 */
export const isEffectSemanticNonNull = (
  field: GraphQLField<unknown, unknown>,
  subscriptionEvent = false,
): boolean => !subscriptionEvent && field.astNode?.returnsEffect === true;

export interface GratosMarkers {
  readonly jit?: false;
  readonly semanticNonNull?: true;
}

/**
 * The `gratos` markers for a field with a resolve method, or `null` when it has none.
 * `semanticNonNull` is set where codegen would otherwise emit `assertNonNull` around an Effect.
 */
export const gratosFieldMarkers = (
  field: GraphQLField<unknown, unknown>,
  resolver: ResolverDefinition | undefined,
  isSubscription: boolean,
): GratosMarkers | null => {
  const hasSemanticNonNull =
    field.astNode?.directives?.some(
      (directive) => directive.name.value === SEMANTIC_NON_NULL_DIRECTIVE,
    ) ?? false;
  const usesInfo =
    resolver !== undefined &&
    resolver.kind !== "property" &&
    (resolver.arguments ?? []).some((argument) => argument.kind === "information");
  const semanticNonNull = hasSemanticNonNull && isEffectSemanticNonNull(field, isSubscription);
  if (!usesInfo && !semanticNonNull) {
    return null;
  }
  if (usesInfo && semanticNonNull) {
    return { jit: false, semanticNonNull: true };
  }
  return usesInfo ? { jit: false } : { semanticNonNull: true };
};
