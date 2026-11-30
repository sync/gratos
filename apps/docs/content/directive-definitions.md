# Directive definitions

To define a GraphQL directive, put a `@gqlDirective` docblock before a function declaration.

```ts file=apps/docs/content/samples/directive-definitions/cost.ts
import type { Int } from "gratos";
/**
 * @gqlDirective on FIELD_DEFINITION
 */
function cost(args: { credits: Int }) {
  // ...
}
```

```graphql file=apps/docs/content/samples/directive-definitions/generated/schema.graphql
directive @cost(credits: Int!) on FIELD_DEFINITION
```

The directive is defined as a function, but unlike field resolvers, _Gratos never calls it_. A function whose type matches the directive's arguments still helps you write the code that reads your directive's arguments.

To annotate part of your schema with a directive, see [`@gqlAnnotate`](/docs/directive-annotations).

## Locations

The text after the `@gqlDirective` tag is parsed much like a GraphQL directive definition:

1. an optional name for the directive (without one, the function's name is used);
2. an optional `repeatable` keyword, if the directive is repeatable;
3. the `on` keyword, followed by a list of directive [locations](https://spec.graphql.org/October2021/#DirectiveLocation) separated by `|`.

```ts file=apps/docs/content/samples/directive-definitions-locations/applyCost.ts
import type { Int } from "gratos";
/**
 * @gqlDirective cost repeatable on FIELD_DEFINITION | OBJECT
 */
function applyCost(args: { credits: Int }) {
  // ...
}
```

```graphql file=apps/docs/content/samples/directive-definitions-locations/generated/schema.graphql
directive @cost(credits: Int!) repeatable on FIELD_DEFINITION | OBJECT
```

## Arguments

The first argument of the directive function is an object holding the directive's GraphQL arguments, as in the [object-map style](/docs/arguments#object-map-style-fields) of field resolvers.

_Gratos ignores the function's other arguments._ So the function can also be part of the directive's implementation.

```ts file=apps/docs/content/samples/directive-definitions-arguments/myDirective.ts
type SomeType = any;
/**
 * @gqlDirective on FIELD_DEFINITION
 */
function myDirective(args: { someArg: string }, someNonGqlArg: SomeType) {}
```

```graphql file=apps/docs/content/samples/directive-definitions-arguments/generated/schema.graphql
directive @myDirective(someArg: String!) on FIELD_DEFINITION
```

In this style, define default values with the `=` operator, destructuring. You must destructure in the parameter list, not in the function body:

```ts file=apps/docs/content/samples/directive-definitions-defaults/myDirective.ts
/**
 * @gqlDirective on FIELD_DEFINITION
 */
function myDirective({ greeting = "Hello" }: { greeting: string }) {}
```

```graphql file=apps/docs/content/samples/directive-definitions-defaults/generated/schema.graphql
directive @myDirective(greeting: String! = "Hello") on FIELD_DEFINITION
```

Arguments can be marked `@deprecated` with the `@deprecated` JSDoc tag:

```ts file=apps/docs/content/samples/directive-definitions-deprecated/myDirective.ts
/**
 * @gqlDirective on FIELD_DEFINITION
 */
function myDirective(args: {
  /** @deprecated Unused! */
  someArg?: string | null;
}) {
  // ...
}
```

```graphql file=apps/docs/content/samples/directive-definitions-deprecated/generated/schema.graphql
directive @myDirective(someArg: String @deprecated(reason: "Unused!")) on FIELD_DEFINITION
```

Adapted from Grats' [Directive Definitions](https://grats.capt.dev/docs/docblock-tags/directive-definitions) page (MIT).
