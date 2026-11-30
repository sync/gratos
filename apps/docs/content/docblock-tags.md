# Docblock tags

To build a GraphQL schema from your code, mark the TypeScript declarations the schema should include with special JSDoc tags, such as `/** @gqlType */` or `/** @gqlField */`.

> **CAUTION:**
> JSDoc comments must begin with `/**` (two asterisks). They may be written on a single line, `/** Like this */`.

> **INFO:**
> - To learn about comment syntax, see [Comment syntax](/docs/comment-syntax).
> - To learn _why_ Gratos uses comments, see [Why use comments?](/docs/why-use-comments)

Each tag maps directly to a concept of the GraphQL [Schema Definition Language](https://graphql.org/learn/schema/) (SDL). These are the JSDoc tags:

- [`@gqlType`](/docs/types)
- [`@gqlField`](/docs/fields)
  - [Root fields](/docs/root-fields)
  - [Arguments](/docs/arguments)
  - [Context](/docs/context)
  - [Info](/docs/info)
- [`@gqlInterface`](/docs/interfaces)
- [`@gqlUnion`](/docs/unions)
- [`@gqlEnum`](/docs/enums)
- [`@gqlScalar`](/docs/scalars)
- [`@gqlInput`](/docs/inputs)
  - [`@oneOf`](/docs/oneof-inputs)
- [`@gqlDirective`](/docs/directive-definitions)
- [`@gqlAnnotate`](/docs/directive-annotations)

> **TIP:**
> These pages aim to be complete, but we hope you feel free to just put one of these docblock tags on the relevant TypeScript class, type, method or function, and let Gratos' error messages guide you.

Adapted from Grats' [Docblock Tags](https://grats.capt.dev/docs/docblock-tags) page (MIT).
