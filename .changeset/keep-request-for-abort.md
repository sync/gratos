---
"gratos-server": patch
---

A client's abort now reaches a resolver waiting on `info.getAbortSignal()` even when nothing but `handle()` holds the `Request`. On Node (undici), a `Request` follows the signal it was built with only while the `Request` is reachable, so a garbage collection during the wait used to lose the abort, and the resolver waited forever. `handle()` now keeps the `Request` alive until it returns or the core's signal has aborted. A streamed response is kept alive by its body, which the platform holds while it sends it, and the Effect route keeps a Web-backed request it rebuilds alive with its source, so a subscription streamed through `effectRoute` also stops when the client leaves.
