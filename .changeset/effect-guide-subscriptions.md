---
"gratos": patch
"gratos-server": patch
---

The bundled Effect guide (`llm-docs/gratos/effect.md`) says where each return type is valid by the `Subscription` type, not by `@gqlSubscriptionField`, lists `Promise<AsyncIterable<A>>` as a subscription source, and says that a list field returning an `AsyncIterable` fails under `jit()` (return an array there, or keep the field on graphql-js with `jit({ isSafe })`).
