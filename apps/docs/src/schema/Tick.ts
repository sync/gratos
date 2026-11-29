// One subscription: a counter that ticks `count` times, `everyMs` apart. D6's search replaces it.
import type { Int } from "gratos";
import { Stream } from "effect";

import { endOf, Probe } from "../services/Probe.ts";
import { Effect } from "effect";

/** One tick of the counter. @gqlType */
export class Tick {
  /** Its number, from 1. @gqlField */
  readonly n: Int;
  /** How many ticks there are in all. @gqlField */
  readonly of: Int;

  constructor(n: number, of: number) {
    this.n = n;
    this.of = of;
  }
}

/**
 * Ticks `count` times (at most 20), the first at once and then every `everyMs` (between 50 ms
 * and 10 s), then completes.
 * @gqlSubscriptionField
 */
export function tick(count: Int, everyMs: Int): Stream.Stream<Tick, never, Probe> {
  const total = Math.min(Math.max(count, 1), 20);
  const interval = Math.min(Math.max(everyMs, 50), 10_000);
  return Stream.tick(interval).pipe(
    Stream.take(total),
    Stream.zipWithIndex,
    Stream.map(([, index]) => new Tick(index + 1, total)),
    Stream.onExit((exit) =>
      Effect.gen(function* () {
        const probe = yield* Probe;
        yield* probe.record({ field: "Subscription.tick", end: endOf(exit) });
      }),
    ),
  );
}
