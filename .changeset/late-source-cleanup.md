---
"gratos": patch
"gratos-server": patch
---

`gratos-server` logs a subscription source's failed cleanup again when the client leaves, or `closeStreams()` is called, while the source is still opening. 0.12.1 stopped logging it. A source whose setup answers later is now covered too: its failure was never logged since 0.11.0. What clients receive doesn't change.

Both packages move to `@dblechoc/gqqql` 0.1.1-fork.2, which makes this possible.
