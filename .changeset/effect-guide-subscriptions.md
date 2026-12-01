---
"gratos": patch
"gratos-server": patch
---

The bundled Effect guide (`llm-docs/gratos/effect.md`) says where each return type is valid by the `Subscription` type, not by `@gqlSubscriptionField`, and lists `Promise<AsyncIterable<A>>` as a subscription source.
