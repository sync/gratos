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

**Upgrade `gratos` and `gratos-server` together, then run `gratos`** to regenerate `schema.ts`. A schema from an older Gratos is refused with that advice.

**If you act on directive annotations, for permissions above all, rewrite that code.** The graphql-js schema that `onReady`, validation rules and a resolver's `info` see no longer has them in its `extensions`: reading `extensions.gratos.directives` of an annotated element now throws, so that a check cannot pass by finding nothing. After the upgrade, check that a user without the role is refused. [Permissions](https://gratos.dev/docs/permissions) has the new wrapper.

**Breaking, `gratos`:**

- The generated `schema.ts` works with `gratos-server` only: it no longer plugs into other GraphQL servers, nor merges with a graphql-js schema.
- To change a resolver, copy the schema: `{ ...schema, fields: { ...schema.fields, "Query.order": { resolve } } }`. A field that is a plain property of its object has no entry.
- Directive annotations moved from each graphql-js object's `extensions.gratos.directives` to `schema.directives`, by coordinate: `"Query.order": [{ name: "assert", args: { is: "ADMIN" } }]`. Loop over `schema.directives`, replace entries in a copy of `schema.fields`, and serve that copy; a plain property has no entry, so wrap `source[name]`.
- A custom `libraryImport` module must also export the type `GratosSchema`.
- `EXPERIMENTAL__emitResolverMap` is removed: `schema.fields` is the resolver map.

**Breaking, `gratos-server`:**

- `createServer({ schema })`, `control.schema()`, `control.replaceSchema()`, `onServer`, `effectSchema()` and `withIncrementalDirectives()` take and give a `GratosSchema`. `onReady` still gets the graphql-js schema.
- `effectSchema()` returns a copy, and no longer changes the schema it is given: serve the one it returns. From `onServer`, pass it to `control.replaceSchema()`.

The `@semanticNonNull` check moved from the generated code to the server. It runs on the value a field finally has, after your own wrappers, and no longer makes every checked field asynchronous.
