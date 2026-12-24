// Runs an operation on the engine (graphql-js).
import { execute } from "graphql";
import type { DocumentNode, ExecutionArgs, GraphQLSchema, OperationDefinitionNode } from "graphql";

import { hasIncrementalDirectives, incrementalExecutorOf } from "./incremental.ts";
import type { IncrementalFormat } from "./incremental.ts";
import type { Execution, Frame } from "./info.ts";
import type { PromiseOrValue } from "./promise.ts";
import type { Executed } from "./result.ts";
import { readProperty } from "./schema.ts";
import { subscribeOnce } from "./subscribe.ts";

export interface ExecuteOptions {
  readonly schema: GraphQLSchema;
  readonly document: DocumentNode;
  readonly operation: OperationDefinitionNode;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- the client's, not checked yet.
  readonly variables?: Readonly<Record<string, unknown>> | undefined;
  /** What the app's resolvers receive as their context. */
  readonly context?: unknown;
  readonly execution: Execution;
  readonly rootValue?: unknown;
  readonly hideSuggestions?: boolean;
  readonly signal?: AbortSignal | undefined;
  readonly format?: IncrementalFormat | undefined;
}

/**
 * Runs the operation. Queries and mutations go through `execute()`, or, when the schema declares
 * @defer or @stream (`execute()` throws on such a schema, even for an operation that uses neither),
 * through the incremental executor of `format`. Subscriptions go through graphql-js' subscription
 * pipeline, with this package holding the source's iterator (subscribe.ts).
 */
export const executeOperation = (options: ExecuteOptions): PromiseOrValue<Executed> => {
  const { schema, document, operation, execution } = options;
  const frame: Frame = { context: options.context, execution };
  const args: ExecutionArgs = {
    schema,
    document,
    operationName: operation.name?.value,
    variableValues: options.variables,
    contextValue: frame,
    rootValue: options.rootValue,
    hideSuggestions: options.hideSuggestions,
    abortSignal: options.signal,
    fieldResolver: readProperty,
    subscribeFieldResolver: readProperty,
  };
  if (operation.operation === "subscription") {
    return subscribeOnce(args);
  }
  return hasIncrementalDirectives(schema)
    ? incrementalExecutorOf(options.format)(args)
    : execute(args);
};
