// The docs' model samples run as they read (content/samples/): an Effect resolver is a plain
// Effect, tested with a fake layer and no server, and a Stream subscription is a plain Stream.
// content/effect.md quotes this file.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";

import { NotFound, order, Orders } from "../content/samples/effect-resolver/Order.ts";
import { countdown } from "../content/samples/subscription/countdown.ts";

const FakeOrders = Layer.succeed(Orders)({
  byId: (id) => Effect.succeed(id === "o-1" ? { id, total: 42 } : undefined),
});

describe("an Effect resolver", () => {
  it.effect("finds an order", () =>
    Effect.gen(function* () {
      const found = yield* order("o-1").pipe(Effect.provide(FakeOrders));
      expect(found.total).toBe(42);
    }),
  );

  it.effect("fails with its typed error when there is none", () =>
    Effect.gen(function* () {
      const exit = yield* order("o-2").pipe(Effect.provide(FakeOrders), Effect.exit);
      expect(exit).toEqual(Exit.fail(new NotFound({ id: "o-2" })));
    }),
  );
});

describe("a Stream subscription", () => {
  it.effect("counts down to 0, one number a second", () =>
    Effect.gen(function* () {
      const fiber = yield* countdown(3).pipe(Stream.runCollect, Effect.forkChild);
      yield* TestClock.adjust("4 seconds");
      expect(yield* Fiber.join(fiber)).toEqual([3, 2, 1, 0]);
    }),
  );
});
