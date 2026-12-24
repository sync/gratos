// maskErrors(): replaces the message of every unexpected error (one whose original error is not a
// GqlError, such as a plain Error thrown by a resolver) with a generic one, keeping its path
// and locations and dropping its extensions. Errors raised on purpose (a GqlError, gqlError)
// pass unchanged. It covers every payload: a result, each incremental entry of a subsequent
// payload, and each subscription event. It also turns on hideSuggestions for validation and
// execution.
import { mapPayloadErrors, payloadErrors } from "../core/payload.ts";
import type { Plugin } from "../core/types.ts";
import { isGqlError } from "../engine/errors.ts";
import type { GqlResultError } from "../engine/result.ts";

export interface MaskErrorsOptions {
  /** The message unexpected errors get. Default "Unexpected error." */
  readonly message?: string;
}

/** True when the error was not raised on purpose. */
export const isUnexpectedError = (error: GqlResultError): boolean =>
  error.originalError !== undefined && !isGqlError(error.originalError);

export const maskErrors = (options: MaskErrorsOptions = {}): Plugin => {
  const message = options.message ?? "Unexpected error.";
  return {
    name: "maskErrors",
    hideSuggestions: true,
    onResult: (payload) => {
      if (!payloadErrors(payload).some(isUnexpectedError)) {
        return undefined;
      }
      return mapPayloadErrors(payload, (error) =>
        isUnexpectedError(error)
          ? { message, path: error.path, locations: error.locations }
          : error,
      );
    },
  };
};
