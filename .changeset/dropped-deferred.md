---
"gratos-server": patch
---

A `@defer` or `@stream` that ends early because something beside it failed now says so. When a non-null field fails in a deferred fragment, or a stream fails, the unfinished `@defer`s and `@stream`s in the same object end too, without their data. They used to complete as if they were whole; each now has an error in `completed[].errors` (`failures` in Relay's format), with the code `DEFERRED_DROPPED`. `reportErrors()` receives it as well. A part that was never announced in `pending`, such as a `@defer` in the item a stream fails with, has no error of its own.
