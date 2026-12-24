---
"gratos": minor
"gratos-server": minor
---

Resolvers, custom scalars and plugins now use Gratos' own types instead of graphql-js' ones. ["Upgrading to 0.10"](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/server.md#upgrading-to-010) lists each replacement.

**Breaking, for resolvers and scalars:**

- `GqlInfo` is Gratos' own type: `fieldName`, `parentType` (the name), `path` (an array), `operationType`, `variables`, `signal` and `selection`. `info.selection.has("customer", "name")` says whether the query selects a field, across fragments and aliases. `getAbortSignal()`, `fieldNodes`, `operation`, `schema` and the rest of graphql-js' `GraphQLResolveInfo` are gone.
- A custom scalar no longer has `parseLiteral`, and `createServer` refuses one that does. A literal in the document reaches `parseValue` as a plain value, as a variable does. An integer too large for a number arrives as a `bigint`.

**Breaking, for plugins (`gratos-server`):**

- The `wrapExecution` hook and the type `ExecutionWrapper` are gone. Put a request's state on the context value.
- `onReady` gets `{ schema, validate }`: `validate(query)` replaces `validationRules`.
- `onResult` deals in `GqlResult`, and `reportErrors()`, `payloadErrors()` and `mapPayloadErrors()` in `GqlResultError`. `MappedPayload` is gone.

**New:**

- `GqlError`, an error for the client: `throw new GqlError("Not found", { extensions: { code: "NOT_FOUND" } })`. `gqlError()` makes one with an HTTP status. graphql-js' `GraphQLError` still works for now.
- `onExecute` also gets `schema`, `query` (the validated text) and `variables`.
- The Effect layer no longer needs `AsyncLocalStorage`, and an Effect that starts after its request has ended is interrupted instead of joining a later request on the same Request object.
