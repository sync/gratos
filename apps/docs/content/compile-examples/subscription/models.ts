import type { Int } from "gratos";
import { Schedule, Stream } from "effect";

/**
 * Counts down from `from` to 0, one number a second: each number is one event, and the
 * subscription completes after 0.
 * @gqlSubscriptionField
 */
export function countdown(from: Int): Stream.Stream<Int> {
  return Stream.iterate(from, (n) => n - 1).pipe(
    Stream.take(from + 1),
    Stream.schedule(Schedule.spaced("1 second")),
  );
}

// graphql-js serves no schema without a query type, so this one has a query field too.
/** @gqlQueryField */
export function ping(): string {
  return "pong";
}
