---
"gratos": minor
"gratos-server": minor
---

Gratos runs on [gqqql](https://github.com/kitten/gqqql)'s own packages (`@gqqql/*`) instead of our fork, `@dblechoc/gqqql`. Queries without `@defer` or `@stream` get the same answers, but for the two input rules below.

**Breaking, for queries with `@defer` or `@stream`:**

- The later items of a `@stream` wait for each `@defer` at the list's object or above it that is announced with the list or before it.
- When a non-null (`!`) field fails in a deferred fragment, the unfinished `@defer`s and `@stream`s in the same nullable object end without their data and without an error. Fields are nullable in Gratos unless you use `@killsParentOnException`, and a nullable one that fails still ends nothing.
- When two deferred fragments select the same object, and the first payload does not have it, the whole object arrives at once, when all of it is ready.
- When a `@defer` nested in another repeats a field that is selected outside both, neither defers.
- Very many overlapping `@defer`s in one selection are deferred like any others, where past a limit they were all sent in one answer. A client that accepts only JSON now gets a 406 for such a query.

**Breaking, for resolvers and inputs:**

- Arguments are read-only: the calls for a list's items share them. Copy what you change.
- A null variable in `@skip` or `@include` counts as `false`, where it failed the fields beside it.
- A nullable variable that has a non-null default is accepted for a `@oneOf` field.

An argument error of a subscription no longer has a `path` (its `extensions.inputPath` names the argument).

`gratos-server` also no longer logs a list's source (an async iterable, streamed or not) that fails as it closes, and never opens one that comes after the client left. A subscription's source is still closed, and logged. "Upgrading to 0.13" in `server.md` has the whole list.
