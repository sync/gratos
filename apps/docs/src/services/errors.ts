// The app's typed failures: the error union every resolver's Effect may fail with. A new tag
// added here fails the type check of graphql.ts's exhaustive `failure` mapper until it is mapped.
import { Schema } from "effect";

/** A global id that is malformed, or names a record that does not exist. */
export class InvalidId extends Schema.TaggedError<InvalidId>()("InvalidId", {
  id: Schema.String,
}) {}

export type AppError = InvalidId;

/** Tells an AppError from anything else a resolver fails with (effectSchema's `isFailure`). */
export const isAppError: (error: unknown) => error is AppError = Schema.is(InvalidId);
