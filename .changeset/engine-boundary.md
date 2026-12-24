---
"gratos": minor
"gratos-server": minor
---

Resolvers, custom scalars and plugins now use Gratos' own types instead of graphql-js' ones. ["Upgrading to 0.10"](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/server.md#upgrading-to-010) lists each replacement.

**Breaking, for resolvers and scalars:**

- `GqlInfo` is Gratos' own type: `fieldName`, `parentType` (the name), `path` (an array), `operationType`, `variables`, `signal` and `selection`. `info.selection.has("customer", "name")` says whether the query selects a field, across fragments and aliases. `getAbortSignal()`, `fieldNodes`, `operation`, `schema` and the rest of graphql-js' `GraphQLResolveInfo` are gone.
- A custom scalar no longer has `parseLiteral`, and `createServer` refuses one that does. A literal in the document reaches `parseValue` as a plain value, as a variable does. An integer outside JavaScript's safe range arrives as a `bigint`, and an enum value as a string.

**Breaking, for plugins (`gratos-server`):**

- The `wrapExecution` hook and the type `ExecutionWrapper` are gone. Put a request's state on the context value.
- `onExecute` gets one argument. The schema and the variables are in it; **a check that read the context from the second one moves to `onContext`**, which can throw too. Reading the second one fails the request, and `createServer` refuses a plugin with a `wrapExecution`.
- `gqlError()` and `cancelled()`, and `fromCause()` for a typed failure, give a `GqlError`, which is not an `instanceof GraphQLError`.
- `onReady` gets `{ schema, validate }`: `validate(query)` replaces `validationRules`.
- `onResult` deals in `GqlResult`, and `reportErrors()`, `payloadErrors()` and `mapPayloadErrors()` in `GqlResultError`. `MappedPayload` is gone, and `wrapSubscribe` has one type parameter.
- The errors `onResult` reads are plain objects, not `GraphQLError`s. Only their `message`, `path`, `locations` and `extensions` are sent.
- `trustedDocuments()` also checks each document against `maxTokens`, at startup and in `replaceSchema`.

**New:**

- `GqlError`, an error for the client: `throw new GqlError("Not found", { extensions: { code: "NOT_FOUND" } })`. `gqlError()` makes one with an HTTP status. graphql-js' `GraphQLError` still works for now.
- A custom scalar without a `serialize` may give a `bigint`, also inside an object or a list: it is sent as a number, with all its digits.
- `onExecute` also gets `schema`, `query` (the validated text) and `variables`.
- The Effect layer no longer needs `AsyncLocalStorage`, and a query's Effect that comes after its request has ended never joins a later request on the same Request object.
