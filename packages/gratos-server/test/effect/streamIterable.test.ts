// The Effect layer's copy of Stream.toAsyncIterableWith (src/effect/streamIterable.ts) changes
// only how `return()` interrupts: everything else is upstream's. Here, the scope a Stream sees:
// the caller's, from the context the iterable runs with, as upstream gives it.
import { Effect, Scope, Stream } from "effect";
import { Context } from "effect";
import { describe, expect, it } from "vitest";

import { toAsyncIterable } from "../../src/effect/streamIterable.ts";

describe("the Stream as an AsyncIterable", () => {
  it("gives the Stream the caller's Scope, as Stream.toAsyncIterableWith does", async () => {
    const caller = Scope.makeUnsafe();
    const context = Context.make(Scope.Scope, caller);
    const stream = Stream.fromEffect(Effect.service(Scope.Scope));
    const [upstream] = await Array.fromAsync(Stream.toAsyncIterableWith(stream, context));
    const [copy] = await Array.fromAsync(toAsyncIterable(stream, context, () => undefined));
    expect(upstream).toBe(caller);
    expect(copy).toBe(caller);
  });
});
