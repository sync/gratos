---
"gratos-server": minor
---

A new incremental format for Relay: `Accept: multipart/mixed; incrementalSpec=relay` gets `@defer` and `@stream` results as the payloads Relay's network layer reads as they are, so a Relay fetch function needs a multipart reader and no converter. Each part is an array of payloads Relay can apply as one batch: each streamed item at `[...listPath, index]`, each deferred fragment once it completes (with its whole selection, so no `deferDeduplicatedFields`, and with its field errors), failures listed on a payload Relay skips, and `hasNext: false` on the response's last payload. The executors run graphql 17's format (`ExecuteInput.incrementalFormat` is `"incrementalSpec=v0.2"`), and the result hooks see its payloads before they are converted. Under this format, a query whose `@defer` or `@stream` has no label is refused before it runs, with a request error (400 under `application/graphql-response+json`). New export: `INCREMENTAL_SPEC_RELAY`.
