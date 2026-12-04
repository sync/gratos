---
"gratos": minor
"gratos-server": minor
---

Effect 4.2.0: `effect` and `@effect/platform-node` are now peers at `^4.2.0`. A Stream subscription source that the request closes while its pull is starting is interrupted and released by Effect's own iterator, as it is in 4.2.0, with no extra wait in Gratos.
