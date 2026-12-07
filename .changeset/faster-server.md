---
"gratos-server": patch
---

Speed up `gratos-server`'s request and Effect resolver hot paths with no change in behaviour:

- Flatten the per-request Effect scope context once via `Context.makeUnsafe` and lazily cache `runForkWith` per bound request (keeping the single `Effect.useSpan` + `Effect.withParentSpan` tracing path and `captureStackTrace: false`).
- Detach linked `AbortController` listeners explicitly on core aborts instead of passing `{ signal }` to `addEventListener`, preserving the exact abort-link lifetimes without Node's per-listener `WeakRef` overhead.
- Consolidate the per-`Request` `WeakMap`/`WeakSet` tables in `requestState` into a single `WeakMap`.
- Fast-path `wrapExecution` dispatch for 0 or 1 hooks and skip the `onResult` loop when no result hooks are registered.
- Reuse module-level `TextEncoder`/`TextDecoder` instances, static JSON response header objects, and single-chunk body decoding (still capturing a fixed-length `Uint8Array` view at receipt).

Measured throughput improvements against `0.6.2` on alternating 3-round runs: `bench:effect` ~1.12×, `large-effect` ~1.13×, `large-effect-jit` ~1.16×, `large-plain-jit` ~1.04×, `simple-plain` ~1.19×, `simple-plain-jit` ~1.52×, `simple-effect` ~1.13×, `simple-effect-jit` ~1.23×, `simple-plugins` ~1.21×; `bench:plain` and `bench:subscriptions` are unchanged (~1.00×–1.03×).
