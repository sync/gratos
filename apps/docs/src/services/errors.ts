// The app's typed failures: the error union every resolver's Effect may fail with. A new tag
// added here fails the type check of graphql.ts's exhaustive `failure` mapper until it is mapped.
import { Schema } from "effect";

/** A global id that is malformed, or names a record that does not exist. */
export class InvalidId extends Schema.TaggedError<InvalidId>()("InvalidId", {
  id: Schema.String,
}) {}

/** A connection's `after` that is not one of its cursors, or a negative `first`. */
export class InvalidPage extends Schema.TaggedError<InvalidPage>()("InvalidPage", {
  reason: Schema.String,
}) {}

/** The content index refers to a record it does not hold (a bug in scripts/content.ts). */
export class MissingRecord extends Schema.TaggedError<MissingRecord>()("MissingRecord", {
  what: Schema.String,
}) {}

export type AppError = InvalidId | InvalidPage | MissingRecord;

/** Tells an AppError from anything else a resolver fails with (effectSchema's `isFailure`). */
export const isAppError: (error: unknown) => error is AppError = Schema.is(
  Schema.Union([InvalidId, InvalidPage, MissingRecord]),
);

/** The most characters of a caller's value an error message repeats. */
export const ECHO_LIMIT = 64;

/**
 * `value` as an error message repeats it: its first `limit` characters (code points, so no
 * surrogate pair is split; default ECHO_LIMIT), then "…" when it was longer. A caller's id or
 * cursor may be 30 KiB.
 */
export const echoed = (value: string, limit: number = ECHO_LIMIT): string => {
  // `limit` code points take at most twice as many code units: one more tells a longer value.
  const characters = Array.from(value.slice(0, limit * 2 + 1));
  return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : value;
};
