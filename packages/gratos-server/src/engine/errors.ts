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
    this.extensions = options.extensions ?? {};
    // As the engine's errors have it, so a copy ({ ...error }) keeps its message.
    Object.defineProperty(this, "message", { enumerable: true });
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

/** Makes a copy (`{ ...error }`) of an engine's error keep its `originalError`. */
export const exposeOriginal = (error: GqlResultError): void => {
  if (error instanceof GraphQLError && error.originalError !== undefined) {
    Object.defineProperty(error, "originalError", { enumerable: true });
  }
};

/** The error as it is sent: of one that a hook made, only what a client may see. */
export const sentError = (error: GqlResultError): GqlResultError => {
  if (error instanceof GraphQLError) {
    return error;
  }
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
