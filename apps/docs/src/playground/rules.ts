// The playground's rules, without its server: QueriesOnlyRule and MaxAliasLengthRule, which the
// server validates every document with, playgroundProblems, what the server would refuse, and
// playgroundLinkProblems, which the content pipeline (scripts/content.ts) runs on a GraphQL block
// before it links the block to the playground, so no link opens a query the playground refuses.
import { selectionDepth } from "gratos-server";
import {
  GraphQLDeferDirective,
  GraphQLError,
  GraphQLSchema,
  GraphQLStreamDirective,
  Kind,
  parse,
  specifiedRules,
  validate,
} from "graphql";
import type { ValidationRule } from "graphql";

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
 * Refuses an alias longer than PLAYGROUND_LIMITS.maxAliasLength characters (ALIAS_TOO_LONG): the
 * answer repeats each key once per list item, and the cost estimate counts a field 1 whatever its
 * key, so a key must stay short for that 1 to cover it. The message says the length, not the alias.
 */
export const MaxAliasLengthRule: ValidationRule = (context) => ({
  Field(node) {
    const length = node.alias?.value.length ?? 0;
    if (length > PLAYGROUND_LIMITS.maxAliasLength) {
      context.reportError(
        new GraphQLError(
          `An alias is ${String(length)} characters long; the limit is ${String(PLAYGROUND_LIMITS.maxAliasLength)}.`,
          { nodes: [node], extensions: { code: "ALIAS_TOO_LONG" } },
        ),
      );
    }
  },
});

/** The playground's own validation rules, beside graphql's specified ones. */
export const PLAYGROUND_RULES: ReadonlyArray<ValidationRule> = [
  QueriesOnlyRule,
  MaxAliasLengthRule,
];

/**
 * Why the playground would refuse `text` before running it, or nothing: a syntax error or more
 * than maxTokens tokens, a validation error (PLAYGROUND_RULES included, with @defer and @stream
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
  const config = schema.toConfig();
  const executable = new GraphQLSchema({
    ...config,
    directives: [...config.directives, GraphQLDeferDirective, GraphQLStreamDirective],
  });
  const errors = validate(executable, document, [...specifiedRules, ...PLAYGROUND_RULES]);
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

const encoder = new TextEncoder();

/**
 * Why a link to the playground must not open `text`, or nothing: it is not an operation (a
 * schema), it holds other than exactly one operation (a link's Run sends no operationName, so the
 * server would refuse several), a variable of it is non-null with no default (a link's Run sends
 * no variables, so GraphQL would refuse it), the JSON body Run sends for it (`{ "query": text }`)
 * is over maxBodyBytes, or playgroundProblems.
 */
export const playgroundLinkProblems = (
  schema: GraphQLSchema,
  text: string,
): ReadonlyArray<string> => {
  let definitions;
  try {
    ({ definitions } = parse(text, { maxLexicalTokens: PLAYGROUND_LIMITS.maxTokens }));
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  if (
    !definitions.every(
      (definition) =>
        definition.kind === Kind.OPERATION_DEFINITION ||
        definition.kind === Kind.FRAGMENT_DEFINITION,
    )
  ) {
    return ["it is not an operation"];
  }
  const operations = definitions.filter(
    (definition) => definition.kind === Kind.OPERATION_DEFINITION,
  );
  const [operation] = operations;
  if (operations.length !== 1 || operation === undefined) {
    return [
      `it has ${String(operations.length)} operations; a link runs its only one, and sends no operationName`,
    ];
  }
  const required = (operation.variableDefinitions ?? []).filter(
    (variable) => variable.type.kind === Kind.NON_NULL_TYPE && variable.defaultValue === undefined,
  );
  if (required.length > 0) {
    return required.map(
      (variable) =>
        `its variable $${variable.variable.name.value} is required and has no default; a link sends no variables`,
    );
  }
  const bytes = encoder.encode(JSON.stringify({ query: text })).byteLength;
  if (bytes > PLAYGROUND_LIMITS.maxBodyBytes) {
    return [
      `its request body is ${String(bytes)} bytes; the limit is ${String(PLAYGROUND_LIMITS.maxBodyBytes)}`,
    ];
  }
  return playgroundProblems(schema, text);
};
