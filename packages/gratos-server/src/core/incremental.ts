// What the core knows about @defer and @stream (docs/plan.html M4b, D2). A schema that declares
// either directive runs queries through the incremental executor of the negotiated format
// (`legacyExecuteIncrementally` or `experimentalExecuteIncrementally`; plain `execute()` throws on
// such a schema), and every document validated against it must pass `NoIncrementalMutationsRule`,
// whether or not `incremental()` is installed: graphql 17.1 would return the initial result of a
// deferred mutation while its deferred work is still pending, and a `return()` would skip that
// work, so a write could outlive the shutdown drain or be dropped.
import {
  experimentalExecuteIncrementally,
  GraphQLDeferDirective,
  GraphQLError,
  GraphQLStreamDirective,
  Kind,
  legacyExecuteIncrementally,
  visit,
} from "graphql";
import type {
  DirectiveNode,
  DocumentNode,
  FragmentDefinitionNode,
  GraphQLSchema,
  OperationDefinitionNode,
  SelectionSetNode,
  ValidationRule,
} from "graphql";

import { INCREMENTAL_SPEC_V02 } from "./http.ts";
import type { IncrementalFormat } from "./http.ts";

const DEFER = GraphQLDeferDirective.name;
const STREAM = GraphQLStreamDirective.name;

/** True for a `@defer` or `@stream` directive. */
export const isIncrementalDirective = (directive: DirectiveNode): boolean =>
  directive.name.value === DEFER || directive.name.value === STREAM;

/** True when the schema declares @defer or @stream (incremental() adds them). */
export const hasIncrementalDirectives = (schema: GraphQLSchema): boolean =>
  schema.getDirective(DEFER) !== undefined || schema.getDirective(STREAM) !== undefined;

/**
 * The incremental executor of a format: graphql 17's own (`experimentalExecuteIncrementally`) for
 * incrementalSpec=v0.2, else the 2022 one (`legacyExecuteIncrementally`), also when the client
 * negotiated no multipart type, so an operation whose @defer does not apply still runs (one that
 * does defer gets the 406).
 */
export const incrementalExecutorOf = (
  format: IncrementalFormat | undefined,
): typeof legacyExecuteIncrementally | typeof experimentalExecuteIncrementally =>
  format === INCREMENTAL_SPEC_V02 ? experimentalExecuteIncrementally : legacyExecuteIncrementally;

/**
 * Rejects @defer and @stream on mutation operations, in the operation itself or in any fragment
 * it reaches (`getRecursivelyReferencedFragments`), whatever their `if` argument. The core runs
 * it on every document validated against a schema that declares either directive.
 */
export const NoIncrementalMutationsRule: ValidationRule = (context) => ({
  OperationDefinition: (operation) => {
    if (operation.operation !== "mutation") {
      return undefined;
    }
    const name = operation.name === undefined ? "" : ` "${operation.name.value}"`;
    const check = (selectionSet: SelectionSetNode): void => {
      visit(selectionSet, {
        Directive: (directive) => {
          if (isIncrementalDirective(directive)) {
            context.reportError(
              new GraphQLError(
                `@${directive.name.value} is not supported on mutations: remove it from mutation${name}.`,
                { nodes: [directive] },
              ),
            );
          }
        },
      });
    };
    check(operation.selectionSet);
    for (const fragment of context.getRecursivelyReferencedFragments(operation)) {
      check(fragment.selectionSet);
    }
    return undefined;
  },
});

/** Whether a @defer or @stream has a label Relay can match: a non-empty string. */
const hasLabel = (directive: DirectiveNode): boolean => {
  const label = directive.arguments?.find((argument) => argument.name.value === "label");
  return label?.value.kind === Kind.STRING && label.value.value !== "";
};

/**
 * The @defer and @stream directives of `operation`, and of the fragments it reaches, without a
 * label Relay can match (none, `null` or `""`), whatever their `if` (docs/plan.html R1). graphql's
 * own DeferStreamDirectiveLabelRule makes a label static and unique, but not required.
 */
export const unlabelledDirectives = (
  document: DocumentNode,
  operation: OperationDefinitionNode,
): ReadonlyArray<DirectiveNode> => {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }
  const found: Array<DirectiveNode> = [];
  const visited = new Set<string>();
  const walk = (selectionSet: SelectionSetNode): void => {
    visit(selectionSet, {
      Directive: (directive) => {
        if (isIncrementalDirective(directive) && !hasLabel(directive)) {
          found.push(directive);
        }
      },
      FragmentSpread: (spread) => {
        const name = spread.name.value;
        const fragment = fragments.get(name);
        if (!visited.has(name) && fragment !== undefined) {
          visited.add(name);
          walk(fragment.selectionSet);
        }
      },
    });
  };
  walk(operation.selectionSet);
  return found;
};
