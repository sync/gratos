---
"gratos-server": minor
---

Incremental delivery speaks graphql 17's own format beside the 2022 one. A client that sends
`Accept: multipart/mixed; incrementalSpec=v0.2` gets `pending`, `incremental` (with `id`) and
`completed`, from `experimentalExecuteIncrementally`, which runs a field selected both deferred and
not once. `deferSpec=20220824`, a bare `multipart/mixed`, a wildcard or no Accept header still get
the 2022 format, and only a range that names `incrementalSpec=v0.2` selects the new one; quality
values decide when both are listed, and the Content-Type names the format sent.

- `ExecuteInput.incrementalFormat` is the negotiated format (`undefined` when the client accepts
  no multipart type). `incremental()` and the default executor run the matching graphql function.
  An executor of your own that returns incremental results in the other format gets a 500, its
  result closed unsent. `IncrementalResults` now covers both formats: annotate an object literal
  you build as one of them (`LegacyExperimentalIncrementalExecutionResults`, say) if TypeScript
  cannot tell which.
- `payloadErrors()` and `mapPayloadErrors()` read `completed[].errors` too (a failed deferred
  fragment or stream), so `maskErrors()`, `reportErrors()` and the Effect layer's error count cover
  them.
- An `onResult` replacement of graphql 17's initial payload keeps the `pending` it leaves out, so
  a hook that rebuilds the initial payload from its data, errors and extensions no longer drops the
  work it announces. Every other member is the hook's to keep or leave out.
- New exports: `INCREMENTAL_SPEC` (`"v0.2"`) and the `IncrementalFormat` type.
