# Directive annotations

To annotate the constructs of your schema with [GraphQL directives](https://spec.graphql.org/October2021/#sec-Language.Directives), use the `@gqlAnnotate` docblock tag.

```ts file=apps/docs/content/samples/directive-annotations/greet.ts
/** @gqlDirective on FIELD_DEFINITION */
function myDirective() {
  // ...
}
/**
 * @gqlQueryField
 * @gqlAnnotate myDirective
 */
export function greet(): string {
  return "Hello";
}
```

```graphql file=apps/docs/content/samples/directive-annotations/generated/schema.graphql
directive @myDirective on FIELD_DEFINITION

type Query {
  greet: String @myDirective
}
```

A directive annotation can also pass arguments, in [GraphQL's syntax](https://spec.graphql.org/October2021/#sec-Language.Directives) for arguments:

```ts file=apps/docs/content/samples/directive-annotations-arguments/greet.ts
/** @gqlDirective on FIELD_DEFINITION */
function myDirective(args: { someArg: string }) {
  // ...
}
/**
 * @gqlQueryField
 * @gqlAnnotate myDirective(someArg: "Some String")
 */
export function greet(): string {
  return "Hello";
}
```

```graphql file=apps/docs/content/samples/directive-annotations-arguments/generated/schema.graphql
directive @myDirective(someArg: String!) on FIELD_DEFINITION

type Query {
  greet: String @myDirective(someArg: "Some String")
}
```

> **NOTE:**
> The GraphQL directive `@deprecated` is special: it is a built-in GraphQL directive _and_ has a built-in TypeScript equivalent, the `@deprecated` docblock tag. So a TypeScript `@deprecated` docblock tag becomes a GraphQL `@deprecated` directive.

## Directive validation

The GraphQL specification does not require the arguments of a directive used in the schema to be validated against the directive's definition, but **Gratos validates them**: the arguments of each `@gqlAnnotate` are typechecked against its directive's definition.

## Schema directive annotations at runtime

The directive annotations of your schema are in the generated `.graphql` file. For directives meant for clients or other infrastructure, that is enough.

A directive meant to act during execution is in the schema that the generated `getSchema()` returns, a plain object. **Its `directives` lists the annotations of each element that has some, by [schema coordinate](https://spec.graphql.org/draft/#sec-Schema-Coordinates)**: `Query.order` for a field, `Order` for a type, `Query.order(id:)` for an argument, `Status.OPEN` for an enum value. The generated schema of the sample above holds:

```ts file=apps/docs/content/samples/directive-annotations-arguments/generated/schema.ts
directives: {
    "Query.greet": [{
            name: "myDirective",
            args: {
                someArg: "Some String"
            }
        }]
}
```

It leaves out the directives the server applies itself, such as `@deprecated`. Before 0.10.0, annotations were in each graphql-js object's `extensions.gratos.directives`. The [Permissions](/docs/permissions#permission-directives) guide reads them to check an `@assert` directive.
