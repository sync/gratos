---
"gratos-server": patch
---

A custom scalar's `parseValue` now always receives a `true` or `false` that a client writes in its query. When any argument or input field in your schema had the same value as its default, `{ order(token: true) }` reached the resolver without `parseValue` being called, so a scalar that refuses booleans let it through. Values sent as variables were not affected.
