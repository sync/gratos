// The errors a server deals in: Gratos' own, and the engine's (graphql-js'), which hooks read as
// GqlResultErrors.
import { AbortedGraphQLExecutionError, GraphQLError } from "graphql";

import type { GqlResult, GqlResultError } from "./result.ts";

export interface GqlErrorOptions {
  /** Sent to the client beside the message: `{ code: "NOT_FOUND" }`. */
  readonly extensions?: GqlResultError["extensions"];
  /** What made it fail. It is never sent to the client. */
  readonly cause?: unknown;
}

/**
 * An error for the client: thrown by a resolver or a hook, its message and extensions are sent as
 * they are, where `maskErrors()` hides any other error's. `gqlError` makes one with an HTTP status.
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

/** Whether an error was made for the client: a GqlError, or graphql-js' own GraphQLError. */
export const isGqlError = (error: unknown): error is GqlError | GraphQLError =>
  error instanceof GqlError || error instanceof GraphQLError;

/** Whether an execution failed because its signal aborted. */
export const isAborted = (error: unknown): boolean => error instanceof AbortedGraphQLExecutionError;

/**
 * An error as a result hook receives it: a plain copy, so a hook's own copy (`{ ...error }`) keeps
 * every member, the `originalError` above all. An error that is not the engine's is its own
 * `originalError`: a failed source's GqlError, or one the engine left as it was since it has a
 * `path` of its own.
 */
export const hookError = (error: GqlResultError): GqlResultError => {
  const { message, path, locations, extensions } = error;
  if (!(error instanceof Error)) {
    return error;
  }
  return {
    message,
    path,
    locations,
    extensions,
    originalError: error instanceof GraphQLError ? error.originalError : error,
  };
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
): GqlResultError => {
  const originalError = error instanceof Error ? error : undefined;
  return new GraphQLError(message, { originalError, extensions });
};

/** An errors-only result. */
export const errorResult = (errors: ReadonlyArray<GqlResultError>): GqlResult => ({ errors });
