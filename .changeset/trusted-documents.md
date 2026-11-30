---
"gratos-server": minor
---

Trusted documents and an SSE heartbeat.

- The core reads a top-level `documentId` (the GraphQL over HTTP persisted documents proposal). A `documentId` that is not a string, or one sent with a `query`, is a 400.
- A new plugin hook, `onReady({ schema, validationRules })`, checks every schema before the server serves it, and throws to refuse it: once at startup, after every `onServer` hook (a refusal throws from `createServer`, or fails an async startup), and on every later `control.replaceSchema`, which then keeps the current schema and rethrows.
- `trustedDocuments({ documents })` runs only the documents of a map of id to text, the shape relay-compiler's persisted queries write. It validates every entry in `onReady`, serves a known `documentId` over JSON, `multipart/mixed` and SSE, and refuses an unknown id (`PERSISTED_DOCUMENT_NOT_FOUND`) or a query sent as text (`PERSISTED_DOCUMENT_REQUIRED`) before anything executes.
- GraphQL-over-SSE streams send a `:` comment line after 30 seconds without an event, while the client reads, so proxies that close idle responses keep them open. `createServer({ sseHeartbeatMs })` sets the interval, and `false` turns it off.
- A failed async startup is logged once, not again for every request.
- `gratos-server/effect`: a subscription's Stream now sees why it stopped. When the client leaves, the Stream (its `Stream.onExit`, the finalizers of its scope) is interrupted with `HttpServerError.ClientAbort`, as a field resolver is, instead of a bare interrupt.
