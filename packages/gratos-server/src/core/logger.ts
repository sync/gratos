// The caller's logger, made safe to call from anywhere in the core: it reports on requests, and a
// logger that fails must not break one, nor end the process with an unhandled rejection.
import { isPromiseLike } from "../engine/promise.ts";
import type { Logger } from "./types.ts";

/**
 * Calls a caller's callback, and hands `failed` what it throws or rejects with. The callback is
 * typed to return nothing, but an async one fits that type too, and nobody else would handle its
 * promise.
 */
export const callGuarded = (callback: () => void, failed: (error: unknown) => void): void => {
  try {
    const returned: unknown = callback();
    if (isPromiseLike(returned)) {
      returned.then(undefined, failed);
    }
  } catch (error) {
    failed(error);
  }
};

/** Reports to the console a callback that has nowhere else to report. */
export const reportFailure = (message: string, ...details: ReadonlyArray<unknown>): void => {
  try {
    // oxlint-disable-next-line no-console -- the caller's own reporting has failed.
    console.error(message, ...details);
  } catch {
    // The console fails too: nothing is left to tell.
  }
};

/**
 * `given`, but a method that throws, or returns a promise that rejects (an async logger), never
 * reaches the core: the entry goes to the console instead, with the logger's own error.
 */
export const safeLogger = (given: Logger): Logger => {
  const guarded =
    (level: keyof Logger) =>
    (...entry: Parameters<Logger["error"]>): void => {
      callGuarded(
        () => given[level](...entry),
        (error) => {
          reportFailure("gratos-server: the logger failed.", error, ...entry);
        },
      );
    };
  return { warn: guarded("warn"), error: guarded("error") };
};
