// Documents: parsing and validating them, and finding the operation to run.
import { getOperationAST, parse, specifiedRules, validate } from "graphql";
import type { DocumentNode, GraphQLSchema, OperationDefinitionNode, ValidationRule } from "graphql";

import { hasIncrementalDirectives, NoIncrementalMutationsRule } from "./incremental.ts";
import type { GqlResultError } from "./result.ts";

/** Parses a document, of `maxTokens` lexical tokens at most. Throws the syntax error. */
export const parseDocument = (query: string, maxTokens: number): DocumentNode =>
  parse(query, { maxLexicalTokens: maxTokens });

export type Validate = (
  schema: GraphQLSchema,
  document: DocumentNode,
) => ReadonlyArray<GqlResultError>;

/**
 * Validates with graphql's specified rules and `rules`. A schema that declares @defer or @stream
 * also gets NoIncrementalMutationsRule, with or without incremental(): a deferred mutation could
 * outlive the shutdown drain.
 */
export const makeValidate = (
  rules: ReadonlyArray<ValidationRule>,
  hideSuggestions: boolean,
): Validate => {
  const all = [...specifiedRules, ...rules.filter((rule) => rule !== NoIncrementalMutationsRule)];
  const incremental = [...all, NoIncrementalMutationsRule];
  return (schema, document) =>
    validate(schema, document, hasIncrementalDirectives(schema) ? incremental : all, {
      hideSuggestions,
    });
};

/** The operation of that name, or the only one. `undefined` when there is none to pick. */
export const selectOperation = (
  document: DocumentNode,
  name: string | undefined,
): OperationDefinitionNode | undefined => getOperationAST(document, name) ?? undefined;
