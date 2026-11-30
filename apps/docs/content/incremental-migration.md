# Incremental migration

For an existing application, a key requirement of adopting any new solution is that it can be adopted incrementally. Here are two strategies to adopt Gratos incrementally. Each page describes the strategy in detail, with its workflow.

- **[Schema merging](/docs/schema-merging)**: move fields to Gratos one at a time, and run your GraphQL server against a merged schema: your legacy schema, with Gratos' schema layered on top.
- **[Gradual annotation](/docs/gradual-annotation)**: add Gratos annotations to your code until Gratos sees every type and field of your existing schema. Then switch every request to Gratos' schema.

Adapted from Grats' [Incremental Migration](https://grats.capt.dev/docs/guides/incremental-migration) page (MIT).
