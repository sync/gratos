---
"gratos-server": patch
---

A `logger` that fails no longer breaks a request or ends the process. A logger that threw could make `handle()` reject, and an async one that rejected was an unhandled rejection. Its entry now goes to the console, with its own error. The same holds for a `reportErrors()` log and an `onDefect` callback. An async `onSpanEnd` that rejects goes to the Effect logger, as one that throws did.
