// The errors a server deals in: Gratos' own, and the engine's (gqqql's), which hooks read as
// GqlResultErrors.
import { formatError, responseErrorCause } from "@dblechoc/gqqql/errors";
import type { ErrorRecord, ResponseError } from "@dblechoc/gqqql/errors";
import type { GraphQLResult, IncrementalPayload as EnginePayload } from "@dblechoc/gqqql/execution";

import type { GqlResult, GqlResultError, IncrementalEntry, IncrementalPayload } from "./result.ts";

export interface GqlErrorOptions {
  /** Sent to the client beside the message: `{ code: "NOT_FOUND" }`. */
  readonly extensions?: GqlResultError["extensions"];
  /** What made it fail. It is never sent to the client. */
  readonly cause?: unknown;
}

/**
 * An error for the client: thrown by a resolver or a hook, its message and extensions are sent,
 * where `maskErrors()` hides any other error's. `gqlError` makes one with an HTTP status.
 */
export class GqlError extends Error implements GqlResultError {
  static {
    // On the prototype, so a copy ({ ...error }) does not have it.
    this.prototype.name = "GqlError";
  }

  readonly extensions: NonNullable<GqlResultError["extensions"]>;

  constructor(message: string, options: GqlErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    // As a hook's errors have it, so a copy ({ ...error }) keeps its message.
    Object.defineProperty(this, "message", { enumerable: true });
    this.extensions = options.extensions ?? {};
  }

  toJSON(): Pick<GqlResultError, "message" | "extensions"> {
    const { message, extensions } = this;
    return Object.keys(extensions).length === 0 ? { message } : { message, extensions };
  }
}

/** Whether an error was made for the client. */
export const isGqlError = (error: unknown): error is GqlError => error instanceof GqlError;

/** The `extensions` of what a resolver threw, when it has some. */
const extensionsOf = (thrown: unknown): GqlResultError["extensions"] =>
  typeof thrown === "object" &&
  thrown !== null &&
  "extensions" in thrown &&
  typeof thrown.extensions === "object" &&
  thrown.extensions !== null
    ? { ...thrown.extensions }
    : undefined;

/** The engine's message for a thrown value that has none, such as `undefined`. */
const NO_MESSAGE = "A resolver raised an execution error.";

/** Whether what made the engine report an error is its own record of a leaf value it refused. */
const isRefusedLeaf = (cause: unknown): cause is { readonly cause: Error } =>
  typeof cause === "object" &&
  cause !== null &&
  !(cause instanceof Error) &&
  "cause" in cause &&
  cause.cause instanceof Error;

/**
 * An error of the engine's as a hook receives it. One with a cause happened in the app: a GqlError
 * gives its own message, and anything else is the `originalError`, by which `maskErrors()` hides
 * it. One without is about the request, and is for the client. Call it on the engine's own object,
 * since the engine finds the cause by the object's identity.
 */
const resultError = (error: ResponseError): GqlResultError => {
  const { message, path, locations } = error;
  const reported = responseErrorCause(error);
  // What the scalar's `serialize` threw, for a leaf.
  const cause = isRefusedLeaf(reported) ? reported.cause : reported;
  const added = extensionsOf(cause);
  const extensions = added === undefined ? error.extensions : { ...error.extensions, ...added };
  return {
    message: isGqlError(cause) ? cause.message : message,
    ...(locations === undefined ? null : { locations }),
    ...(path === undefined ? null : { path }),
    ...(extensions === undefined ? null : { extensions }),
    ...(cause === undefined && message !== NO_MESSAGE
      ? null
      : { originalError: cause instanceof Error ? cause : new Error(message, { cause }) }),
  };
};

const withResultErrors = <Entry extends { readonly errors?: ReadonlyArray<ResponseError> }>(
  entry: Entry,
): Omit<Entry, "errors"> & Pick<GqlResult, "errors"> =>
  entry.errors === undefined ? entry : { ...entry, errors: entry.errors.map(resultError) };

type EngineEntry = NonNullable<EnginePayload["incremental"]>[number];

/**
 * An entry of the engine's as a hook receives it. The engine says at which index a stream's items
 * start, in a `subPath`. The incremental format has none there, since items are always added at the
 * end, and Apollo Client would write them inside an item of the list.
 */
const incrementalEntry = (entry: EngineEntry): IncrementalEntry => {
  const adopted: IncrementalEntry = withResultErrors(entry);
  if (adopted.items === undefined) {
    return adopted;
  }
  const { subPath: _start, ...items } = adopted;
  return items;
};

/** A result of the engine's, or a part of one, with its errors as a hook receives them. */
export const hookPayload = (payload: GraphQLResult | EnginePayload): IncrementalPayload => {
  const adopted = withResultErrors(payload);
  return "incremental" in payload || "completed" in payload
    ? {
        ...adopted,
        ...(payload.incremental === undefined
          ? null
          : { incremental: payload.incremental.map(incrementalEntry) }),
        ...(payload.completed === undefined
          ? null
          : { completed: payload.completed.map(withResultErrors) }),
      }
    : adopted;
};

/** A validation error of the engine's as a hook receives it. */
export const recordError = (error: ErrorRecord): GqlResultError => resultError(formatError(error));

/**
 * An error as a result hook receives it: a plain copy, so a hook's own copy (`{ ...error }`) keeps
 * every member, the `originalError` above all. An Error a hook gives is its own `originalError`.
 */
export const hookError = (error: GqlResultError): GqlResultError => {
  if (!(error instanceof Error)) {
    return error;
  }
  const { message, path, locations, extensions }: GqlResultError = error;
  return { message, path, locations, extensions, originalError: error };
};

/** The error as it is sent, after any result hooks: only what a client may see. */
export const sentError = (error: GqlResultError): GqlResultError => {
  const { message, path, locations } = error;
  const extensions = error.extensions ?? {};
  return {
    message,
    ...(locations === undefined ? null : { locations }),
    ...(path === undefined ? null : { path }),
    ...(Object.keys(extensions).length === 0 ? null : { extensions }),
  };
};

/** An error that could not be made for the client: `error` is what it hides. */
export const unexpectedError = (
  message: string,
  error: unknown,
  extensions?: GqlResultError["extensions"],
): GqlResultError => ({
  message,
  ...(extensions === undefined ? null : { extensions }),
  ...(error instanceof Error ? { originalError: error } : null),
});

/** An errors-only result. */
export const errorResult = (errors: ReadonlyArray<GqlResultError>): GqlResult => ({ errors });
