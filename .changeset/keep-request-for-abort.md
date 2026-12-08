---
"gratos-server": patch
---

A client's abort now reaches a resolver waiting on `info.getAbortSignal()` even when nothing but `handle()` holds the `Request`. A `Request` follows the signal it was built with only while it is reachable, so a garbage collection during the wait used to lose the abort, and the resolver waited forever. `handle()` now keeps the `Request` alive until it returns.
