// Runs an operation on the engine (gqqql).
import { Kind } from "@dblechoc/gqqql/ast";
import type { Document, Operation } from "@dblechoc/gqqql/ast";
import type { IncrementalPayload as EnginePayload, GraphQLResult } from "@dblechoc/gqqql/execution";
import {
  defaultMethod,
  returnedErrors,
  validatedDocument,
} from "@dblechoc/gqqql/execution/internal";

import { fragmentsOf } from "./depth.ts";
import { errorResult, GqlError, hookPayload } from "./errors.ts";
import type { Execution } from "./info.ts";
import { isPromiseLike } from "./promise.ts";
import type { PromiseOrValue } from "./promise.ts";
import type { Executed, GqlResult, IncrementalResults } from "./result.ts";
import { visitReached } from "./rules.ts";
import { callMethod, engine } from "./schema.ts";
import type { EngineRequest, EngineSchema } from "./schema.ts";
import { subscribe } from "./subscribe.ts";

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
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const conditions = new WeakMap<Operation, ReadonlyMap<string, string>>();

/** The nullable variables of an operation that a directive's `if: Boolean!` reads, with the directive. */
const conditionsOf = ({
  operation,
  document,
  schema: { schema },
}: ExecuteOptions): ReadonlyMap<string, string> => {
  const nullable = operation.variables.filter(({ type }) => type.kind !== Kind.NonNullType);
  if (nullable.length === 0) {
    return NO_NAMES;
  }
  const known = conditions.get(operation);
  if (known !== undefined) {
    return known;
  }
  const names = new Set(nullable.map(({ name }) => name));
  const found = new Map<string, string>();
  visitReached(fragmentsOf(document), operation, (node) => {
    if (node.kind !== Kind.Directive || !CONDITIONAL.has(node.name)) {
      return;
    }
    const value = node.arguments.find(({ name }) => name === "if")?.value;
    const type = schema.directives
      .get(node.name)
      ?.arguments.find(({ name }) => name === "if")?.type;
    if (value?.kind === Kind.Variable && names.has(value.name) && type?.kind === Kind.NonNullType) {
      found.set(value.name, node.name);
    }
  });
  conditions.set(operation, found);
  return found;
};

const CONDITIONAL = new Set(["skip", "include", "defer", "stream"]);

/**
 * The error of a null given to a directive's `if`, which the engine takes for false: a mutation
 * would run what the client asked to skip.
 */
const nullCondition = (options: ExecuteOptions): GqlError | undefined => {
  const { operation, variables = {} } = options;
  if (operation.variables.length === 0) {
    return undefined;
  }
  for (const [name, directive] of conditionsOf(options)) {
    // One with neither a value nor a default leaves the directive its own default.
    const isNull = Object.hasOwn(variables, name)
      ? variables[name] === null
      : operation.variables.find((variable) => variable.name === name)?.defaultValue?.kind ===
        Kind.Null;
    if (isNull) {
      return new GqlError(`Variable $${name} is null, where @${directive}(if:) needs a Boolean.`);
    }
  }
  return undefined;
};

/** An incremental result: its first payload is waited for, and the others are pulled. */
const incrementalResults = async (
  payloads: AsyncIterableIterator<EnginePayload>,
): Promise<GqlResult | IncrementalResults> => {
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
  const refusal = nullCondition(options);
  if (refusal !== undefined) {
    return errorResult([refusal]);
  }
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
    return subscribe(engineSchema, request);
  }
  const result = engineSchema.incremental
    ? engine.executeIncrementally(request)
    : engine.execute(request);
  return isPromiseLike(result) ? Promise.resolve(result).then(adopt) : adopt(result);
};
