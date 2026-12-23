---
"gratos": minor
"gratos-server": minor
---

graphql-jit support is removed, and a plugin can no longer supply its own executor.

**Breaking, `gratos-server`:**

- `jit()`, the `gratos-server/jit` entry and the optional `graphql-jit` peer are gone. Remove the import, `jit()` from your plugin list and `graphql-jit` from your dependencies: every operation runs on graphql-js.
- `onExecute` can only refuse an operation, by throwing. A plugin that still returns an executor, to deny an operation for example, now fails the request with an error instead: throw a `GraphQLError` (see `gqlError`). To answer a request without executing it, return a Response from `onRequest`.
- `onExecute`'s input no longer has `phase`, `incrementalFormat` or `bindOperation`, and `onPhase` reports only `parse` and `validate`.
- `usesIncrementalDelivery` and the types `Executor`, `ExecutorResult`, `IncrementalFormat`, `IncrementalResults` and `NextExecutor` are no longer exported.

**`gratos`:**

- The compiler no longer writes `extensions.gratos.jit: false` on a field whose resolver takes a `GqlInfo` parameter. Run `gratos` to regenerate your schema, or `gratos --check` fails.
- A resolver that takes a `GqlInfo` parameter now compiles with `EXPERIMENTAL__emitResolverMap`.
