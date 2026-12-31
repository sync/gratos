// Runs an operation on the engine (gqqql).
import type { Document, Operation } from "@gqqql/ast";
import type { IncrementalPayload as EnginePayload, GraphQLResult } from "@gqqql/execution";
import { defaultMethod, returnedErrors, validatedDocument } from "@gqqql/execution/internal";

import { reportDropped } from "./dropped.ts";
import { errorResult, GqlError, hookPayload } from "./errors.ts";
import type { Execution } from "./info.ts";
import { isPromiseLike } from "./promise.ts";
import type { PromiseOrValue } from "./promise.ts";
import type { Executed, GqlResult, IncrementalResults } from "./result.ts";
import { callMethod, engine } from "./schema.ts";
import type { EngineRequest, EngineSchema } from "./schema.ts";
import { subscribe } from "./subscribe.ts";
import type { OnSourceCleanup } from "./subscribe.ts";

export interface ExecuteOptions {
  readonly schema: EngineSchema;
  /** Validated against `schema`. */
  readonly document: Document;
  readonly operation: Operation;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- the client's, not checked yet.
  readonly variables?: Readonly<Record<string, unknown>> | undefined;
  /** What the app's resolvers receive as their context. */
  readonly context?: unknown;
  readonly execution: Execution;
  readonly rootValue?: unknown;
  readonly signal?: AbortSignal | undefined;
  /** For a subscription's source that settles once the signal aborted. */
  readonly onSourceCleanup?: OnSourceCleanup | undefined;
}

/** An incremental result: its first payload is waited for, and the others are pulled. */
const incrementalResults = async (
  payloads: AsyncIterableIterator<EnginePayload>,
): Promise<GqlResult | IncrementalResults> => {
  reportDropped(payloads);
  const first = await payloads.next();
  if (first.done === true) {
    // Only an abort ends it before its first payload, and nothing is sent then.
    return errorResult([new GqlError("The execution was aborted.")]);
  }
  return {
    initialResult: hookPayload(first.value),
    subsequentResults: {
      next: async () => {
        const pulled = await payloads.next();
        return pulled.done === true
          ? { done: true, value: undefined }
          : {
              done: false,
              value: { ...hookPayload(pulled.value), hasNext: pulled.value.hasNext },
            };
      },
      return: async () => {
        await payloads.return?.();
      },
    },
  };
};

const adopt = (
  result: GraphQLResult | AsyncIterableIterator<EnginePayload>,
): PromiseOrValue<GqlResult | IncrementalResults> =>
  Symbol.asyncIterator in result ? incrementalResults(result) : hookPayload(result);

/**
 * Runs the operation: a subscription through subscribe.ts, and any other in the engine's
 * incremental delivery when the schema declares @defer or @stream.
 */
export const executeOperation = (options: ExecuteOptions): PromiseOrValue<Executed> => {
  const { schema: engineSchema, operation } = options;
  const { schema, scalars, resolvers, abstractResolvers } = engineSchema;
  const request: EngineRequest = {
    schema,
    scalars,
    resolvers,
    abstractResolvers,
    document: options.document,
    operationName: operation.name,
    context: { context: options.context, execution: options.execution },
    root: options.rootValue,
    validate: false,
    [validatedDocument]: true,
    [returnedErrors]: true,
    [defaultMethod]: callMethod,
    ...(options.variables === undefined ? null : { variables: options.variables }),
    ...(options.signal === undefined ? null : { signal: options.signal }),
  };
  if (operation.operation === "subscription") {
    return subscribe(engineSchema, request, options.onSourceCleanup);
  }
  const result = engineSchema.incremental
    ? engine.executeIncrementally(request)
    : engine.execute(request);
  return isPromiseLike(result) ? Promise.resolve(result).then(adopt) : adopt(result);
};
