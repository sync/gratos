// Documents: parsing and validating them, and finding the operation to run.
import { Kind } from "@dblechoc/gqqql/ast";
import type { Document, Operation } from "@dblechoc/gqqql/ast";
import { isSyntaxError, syntaxLocation } from "@dblechoc/gqqql/errors";
import { ParserLimitError } from "@dblechoc/gqqql/query-parser";
import { parseCounted } from "@dblechoc/gqqql/query-parser/internal";

import { GqlError, recordError } from "./errors.ts";
import type { GqlErrorOptions } from "./errors.ts";
import type { GqlResultError } from "./result.ts";
import {
  IntrospectionDepthRule,
  NoIncrementalMutationsRule,
  OneOfVariablesRule,
  prepareRules,
} from "./rules.ts";
import type { ValidationRule } from "./rules.ts";
import { engine } from "./schema.ts";
import type { EngineSchema } from "./schema.ts";

/** A document the engine cannot read, and where. */
class GqlSyntaxError extends GqlError {
  readonly locations: GqlResultError["locations"];

  constructor(
    message: string,
    locations: GqlResultError["locations"],
    extensions?: GqlErrorOptions["extensions"],
  ) {
    super(`Syntax Error: ${message}`, { extensions });
    this.locations = locations;
  }
}

/** Parses a document, of `maxTokens` tokens at most. Throws a GqlError, with its `locations`. */
export const parseDocument = (query: string, maxTokens = Infinity): Document => {
  try {
    return parseCounted(query, false, maxTokens).document;
  } catch (error) {
    if (isSyntaxError(error)) {
      throw new GqlSyntaxError(error.message, [syntaxLocation(error)]);
    }
    if (error instanceof ParserLimitError) {
      const reason =
        error.limit === "maxTokens"
          ? `The document has more than ${String(maxTokens)} tokens.`
          : "The document is nested too deeply.";
      throw new GqlSyntaxError(reason, error.locations, error.extensions);
    }
    throw error;
  }
};

export type Validate = (schema: EngineSchema, document: Document) => ReadonlyArray<GqlResultError>;

/** As many errors as a client can use: a hostile document could have one for each token. */
const MAX_ERRORS = 100;

/**
 * Validates with the engine's own rules, IntrospectionDepthRule and `rules`. A schema that declares
 * @defer or @stream also gets NoIncrementalMutationsRule, with or without incremental().
 */
export const makeValidate = (rules: ReadonlyArray<ValidationRule>): Validate => {
  const all = [
    IntrospectionDepthRule,
    OneOfVariablesRule,
    ...rules.filter((rule) => rule !== NoIncrementalMutationsRule),
  ];
  const incremental = [...all, NoIncrementalMutationsRule];
  return (schema, document) => {
    const prepared = prepareRules(schema.incremental ? incremental : all);
    return engine
      .validate(schema.schema, document, {
        scalars: schema.scalars,
        maxErrors: MAX_ERRORS,
        additionalRules: prepared.rules,
      })
      .map((record) => recordError(prepared.restore(record)));
  };
};

/** The operation of that name, or the only one. `undefined` when there is none to pick. */
export const selectOperation = (
  document: Document,
  name: string | undefined,
): Operation | undefined => {
  const operations = document.definitions.filter(
    (definition) => definition.kind === Kind.Operation,
  );
  return name === undefined
    ? operations.length === 1
      ? operations[0]
      : undefined
    : operations.find((operation) => operation.name === name);
};
