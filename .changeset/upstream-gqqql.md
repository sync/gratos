---
"gratos": minor
"gratos-server": minor
---

Gratos runs on [gqqql](https://github.com/kitten/gqqql)'s own packages (`@gqqql/*`) instead of our fork, `@dblechoc/gqqql`. Queries without `@defer` or `@stream` get the same answers, but for the two input rules below.

**Breaking, for queries with `@defer` or `@stream`:**

- The later items of a `@stream` wait for every unfinished `@defer` at the list's object or above it.
- When a non-null (`!`) field fails in a deferred fragment, the unfinished `@defer`s and `@stream`s in the same nullable object end without their data and without an error. Fields are nullable in Gratos unless you use `@killsParentOnException`, and a nullable one that fails still ends nothing.
- Two deferred fragments that select the same object, one the first payload does not have, arrive together.
- A `@defer` nested in another, that repeats a field already selected above it, defers nothing.

**Breaking, for resolvers and inputs:**

- Arguments are read-only: the calls for a list's items share them. Copy what you change.
- A null variable in `@skip` or `@include` counts as `false`, where it failed the fields beside it.
- A nullable variable that has a default is accepted for a `@oneOf` field.

`gratos-server` also no longer logs a `@stream`ed list's source that fails as it closes, and never opens one that comes after the client left. A subscription's source is still closed, and logged. "Upgrading to 0.13" in `server.md` has the whole list.
