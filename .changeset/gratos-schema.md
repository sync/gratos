---
"gratos": minor
"gratos-server": minor
---

`getSchema()` returns your schema as plain data, a `GratosSchema`, instead of a graphql-js `GraphQLSchema`.

```ts
{
  typeDefs: `type Query { order(id: ID!): Order }`,
  fields: { "Query.order": { resolve(_source, args) { … } } },
}
```

**Upgrade `gratos` and `gratos-server` together, then run `gratos`** to regenerate `schema.ts`. `createServer` given a schema from an older Gratos says so.

**Breaking, `gratos`:**

- The generated `schema.ts` works with `gratos-server` only: it no longer plugs into other GraphQL servers, nor merges with a graphql-js schema.
- To change a resolver, copy the schema: `{ ...schema, fields: { ...schema.fields, "Query.order": { resolve } } }`. A field that is a plain property of its object has no entry.
- Directive annotations moved from each graphql-js object's `extensions.gratos.directives` to `schema.directives`, by coordinate: `"Query.order": [{ name: "assert", args: { is: "ADMIN" } }]`. Loop over `schema.directives` and replace entries in `schema.fields`; a plain property has no entry, so wrap `source[name]`.
- `EXPERIMENTAL__emitResolverMap` is removed: `schema.fields` is the resolver map.

**Breaking, `gratos-server`:**

- `createServer({ schema })`, `control.schema()`, `control.replaceSchema()`, `onServer`, `effectSchema()` and `withIncrementalDirectives()` take and give a `GratosSchema`. `onReady` still gets the graphql-js schema.
- `effectSchema()` returns a copy, and no longer changes the schema it is given.

The `@semanticNonNull` check moved from the generated code to the server. It runs on the value a field finally has, after your own wrappers, and no longer makes every checked field asynchronous.
