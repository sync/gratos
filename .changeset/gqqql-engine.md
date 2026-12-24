---
"gratos": minor
"gratos-server": minor
---

`gratos-server` runs operations on [gqqql](https://github.com/kitten/gqqql) (a fork of it, `@dblechoc/gqqql`) instead of graphql-js. In our benchmark a plain resolver serves about 1.8 times as many requests a second, and an Effect resolver about 1.1 times. Resolvers, `GqlInfo` and the generated schema don't change. ["Upgrading to 0.11"](https://github.com/sync/gratos/blob/main/packages/gratos/llm-docs/gratos/server.md#upgrading-to-011) lists each replacement.

`graphql` is no longer a peer of `gratos-server`. `gratos`, the compiler, still needs it, as a development dependency.

**Breaking, for clients:**

- The 2022 format of `@defer` and `@stream` (`deferSpec=20220824`) is gone. `incrementalSpec=v0.2` is now the default, also for a bare `multipart/mixed`, and `incrementalSpec=relay` stays. **Apollo Client 4: use `GraphQL17Alpha9Handler`. Apollo Client 3 cannot read it:** its `@defer` queries get a 406, so remove the directive or upgrade.
- Error messages are worded differently (`Field viewer is not defined on Query.`), never suggest names, and have `extensions.coordinate`. Only a syntax error has `locations`.

**Breaking, for resolvers and scalars:**

- **graphql-js' `GraphQLError` is no longer an error for the client:** `maskErrors()` hides its message. Throw a `GqlError`, or `gqlError()` for an HTTP status.
- A result must already have its field's type. A numeric string for an `Int` or a `Float`, a number for a `String` or a `Boolean`, a `Date` or a `bigint` for any of them, is now an error on that field: convert it in the resolver. An `ID` may still be a number.
- `info.variables`, and an input object that is a default of the schema, have no prototype, as other input objects had none already: use `Object.hasOwn(input, "x")`, not `input.hasOwnProperty("x")`.
- A custom scalar's `serialize` that throws is masked like any other unexpected error, unless it throws a `GqlError`.

**Breaking, for plugins:**

- The `schema`, `document` and `operation` that hooks receive are gqqql's, and `validationRules` are too. Import `parse`, `visit`, `Kind`, `getField` and the types from the new entry `gratos-server/graphql`. **Port every rule, a depth or cost limit above all.** One with a graphql-js visitor (`{ Field: … }`) fails the request, but one with only `enter` lets it through: `node.kind` is a number now, never `"Field"`.
- **A name is a plain string:** `operation.name`, not `operation.name?.value`, and `field.name`, not `field.name.value`. The type checker finds the old ones, but in plain JavaScript they are quietly `undefined`, so a hook that blocks an operation or a field by its name would let it through. `operation.operation` doesn't change.
- `DEFER_SPEC` and a plugin's `hideSuggestions` are gone.

**Also different:**

- A document nested more than 256 levels deep is refused, and comments no longer count towards `maxTokens`.
- Once a non-null field has failed, the rest of its parent may not run, and its errors may be missing.
- Streamed items that are ready together arrive in one part. A `@stream` on a list that is also selected without it, or in a `@defer`, is ignored. A failed stream drops what its items still deferred.
- An `ID` made from a number is written out in full (`1e21` is `"1000000000000000000000"`).
- A subscription's source, or a list's AsyncIterable, that opens after its client left is now closed.
- When a result is closed early, a failed cleanup of its lists' open AsyncIterables is logged, as a subscription's source already was. A response that is refused (a 406, a failing hook's 500) no longer waits for either cleanup.
- `info.selection` fails its field past 65,536 steps in a request.
