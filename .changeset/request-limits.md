---
"gratos": minor
"gratos-server": minor
---

New limits for a server that takes any query.

**Breaking:** a query sent as text is refused when it is longer than 65,536 characters (400, `QUERY_TOO_LONG`), or when the names of its fields are longer than that together, with each fragment written out where it is spread. Raise it with `createServer({ maxQueryLength })`, or turn it off with `Infinity`. Trusted documents are not checked.

- `incremental({ maxDeferred })` refuses an operation that uses `@defer` and `@stream` more often than that (400, `TOO_MANY_DEFERRED`). There is no limit by default. `deferredCount()` is the same count, for a check of your own.
- The document cache and `apq()`'s store also bound the memory they keep, so very large queries leave room for fewer.
- `apq()` refuses a `sha256Hash` that is not a SHA-256 (400, `PERSISTED_QUERY_NOT_SUPPORTED`).
- `maskErrors({ message })` now applies to a subscription whose source throws something other than an Error: it got the default message.
- `reportErrors()` and `maskErrors()` handle a deferred part with a very large number of errors, where the response used to fail.

"A server that takes any query" in `server.md` lists what else such a server needs.
