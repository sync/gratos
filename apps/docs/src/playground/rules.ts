// The playground's rules, without its server: QueriesOnlyRule, which the server validates every
// document with, and playgroundProblems, which the content pipeline (scripts/content.ts) runs on a
// GraphQL block before it links the block to the playground, so no link opens a query the
// playground refuses.
import { selectionDepth, withIncrementalDirectives } from "gratos-server";
import { GraphQLError, Kind, parse, specifiedRules, validate } from "graphql";
import type { GraphQLSchema, ValidationRule } from "graphql";

import { operationCost } from "./cost.ts";
import { PLAYGROUND_LIMITS } from "./limits.ts";

/** Refuses every operation but a query (a subscription; a mutation, which the schema lacks). */
export const QueriesOnlyRule: ValidationRule = (context) => ({
  OperationDefinition(node) {
    if (node.operation !== "query") {
      context.reportError(
        new GraphQLError(`The playground runs queries only, not a ${node.operation}.`, {
          nodes: [node],
          extensions: { code: "QUERIES_ONLY" },
        }),
      );
    }
  },
});

/**
 * Why the playground would refuse `text` before running it, or nothing: a syntax error or more
 * than maxTokens tokens, a validation error (QueriesOnlyRule included, with @defer and @stream
 * declared as incremental() declares them), a depth over maxDepth, or an estimated cost over
 * maxCost (with no variables: each takes its default). The content pipeline links a block to the
 * playground only when this is empty.
 */
export const playgroundProblems = (schema: GraphQLSchema, text: string): ReadonlyArray<string> => {
  let document;
  try {
    document = parse(text, { maxLexicalTokens: PLAYGROUND_LIMITS.maxTokens });
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const executable = withIncrementalDirectives(schema);
  const errors = validate(executable, document, [...specifiedRules, QueriesOnlyRule]);
  if (errors.length > 0) {
    return errors.map((error) => error.message);
  }
  const problems: Array<string> = [];
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    const depth = selectionDepth(document, definition.selectionSet);
    if (depth > PLAYGROUND_LIMITS.maxDepth) {
      problems.push(
        `nested ${String(depth)} levels deep; the limit is ${String(PLAYGROUND_LIMITS.maxDepth)}`,
      );
    }
    const cost = operationCost(executable, document, definition);
    if (cost > PLAYGROUND_LIMITS.maxCost) {
      problems.push(
        `costs ${cost.toLocaleString("en")}; the limit is ${PLAYGROUND_LIMITS.maxCost.toLocaleString("en")}`,
      );
    }
  }
  return problems;
};
