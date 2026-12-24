// What the core knows about @defer and @stream (docs/plan.html M4b, D2). A schema that declares
// either directive runs queries through the engine's incremental executor, and every document
// validated against it must pass NoIncrementalMutationsRule (rules.ts).
import { Kind } from "@dblechoc/gqqql/ast";
import type { Directive, Document, Operation, SelectionSet } from "@dblechoc/gqqql/ast";
import { parseSchemaExtension } from "@dblechoc/gqqql/schema-parser";
import { visitAll } from "@dblechoc/gqqql/visitor";

import { MULTIPART_MIXED, RELAY_PAYLOADS } from "../core/http.ts";
import { fragmentsOf } from "./depth.ts";
import { GqlError } from "./errors.ts";
import type { GqlResultError } from "./result.ts";
import { isIncrementalDirective } from "./rules.ts";

const DIRECTIVES = {
  defer: `"Directs the executor to defer this fragment when the \`if\` argument is true or undefined."
directive @defer(
  "Deferred when true or undefined."
  if: Boolean! = true
  "Unique name"
  label: String
) on FRAGMENT_SPREAD | INLINE_FRAGMENT`,
  stream: `"Directs the executor to stream plural fields when the \`if\` argument is true or undefined."
directive @stream(
  "Stream when true or undefined."
  if: Boolean! = true
  "Unique name"
  label: String
  "Number of items to return immediately"
  initialCount: Int! = 0
) on FIELD`,
};

/** The type definitions with @defer and @stream added: the same text when it has both. */
export const addIncrementalDirectives = (typeDefs: string): string => {
  const declared = new Set(
    parseSchemaExtension(typeDefs).definitions.map((definition) =>
      definition.kind === Kind.DirectiveDefinition ? definition.name : undefined,
    ),
  );
  const missing = Object.entries(DIRECTIVES).flatMap(([name, sdl]) =>
    declared.has(name) ? [] : [sdl],
  );
  return missing.length === 0 ? typeDefs : [typeDefs, ...missing].join("\n\n");
};

/** Whether a @defer or @stream has a label Relay can match: a non-empty string. */
const hasLabel = (directive: Directive): boolean => {
  const label = directive.arguments.find(({ name }) => name === "label")?.value;
  return label?.kind === Kind.String && label.value !== "";
};

/**
 * An error for each @defer and @stream of `operation`, and of the fragments it reaches, without a
 * label Relay can match (none, `null` or `""`), whatever their `if` (docs/plan.html R1). The
 * engine's own rules make a label static and unique, but not required.
 */
export const unlabelledErrors = (
  document: Document,
  operation: Operation,
): ReadonlyArray<GqlResultError> => {
  const fragments = fragmentsOf(document);
  const found: Array<GqlResultError> = [];
  const visited = new Set<string>();
  const walk = (selectionSet: SelectionSet): void => {
    visitAll(selectionSet, {
      enter: (node) => {
        if (node.kind === Kind.Directive) {
          if (isIncrementalDirective(node) && !hasLabel(node)) {
            found.push(
              new GqlError(
                `@${node.name} needs a label with Accept: ${MULTIPART_MIXED}; ${RELAY_PAYLOADS}: Relay matches each deferred or streamed payload by its label.`,
              ),
            );
          }
        } else if (node.kind === Kind.FragmentSpread && !visited.has(node.name)) {
          visited.add(node.name);
          const fragment = fragments.get(node.name);
          if (fragment !== undefined) {
            walk(fragment.selectionSet);
          }
        }
      },
    });
  };
  walk(operation.selectionSet);
  return found;
};
