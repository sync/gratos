# Deprecated

GraphQL can mark fields, input fields, arguments and enum values as [`@deprecated`](https://spec.graphql.org/draft/#sec--deprecated), with an optional reason. Tools like [GraphiQL](https://github.com/graphql/graphiql) and [editor integrations](https://marketplace.visualstudio.com/items?itemName=meta.relay) show it to developers.

Gratos reads the `@deprecated` JSDoc tag, on fields, enum values and arguments. The text after the tag, if any, is the reason.

## Field example

```ts file=apps/docs/content/samples/deprecated-field/User.ts
/** @gqlType */
class User {
  /**
   * @gqlField
   * @deprecated Please use myNewField instead.
   */
  oldField: string;

  /** @gqlField */
  newField: string;

  constructor(oldField: string, newField: string) {
    this.oldField = oldField;
    this.newField = newField;
  }
}
```

```graphql file=apps/docs/content/samples/deprecated-field/generated/schema.graphql
type User {
  newField: String
  oldField: String @deprecated(reason: "Please use myNewField instead.")
}
```

## Overlap with TypeScript's `@deprecated`

TypeScript also treats a construct whose docblock has `@deprecated` specially: the editor shows its uses struck through and greyed out. In general this overlap is a feature, since your own code should not use a deprecated field either. But if you want to deprecate a field, an argument or another construct in your schema and not in your code, define a method or function for GraphQL only, which wraps the one that is not deprecated:

```ts file=apps/docs/content/samples/deprecated-wrapper/User.ts
/** @gqlType */
class User {
  // Not deprecated!
  name: string;

  constructor(name: string) {
    this.name = name;
  }

  /**
   * @gqlField name
   * @deprecated Not supported externally any more
   */
  graphQLName(): string {
    return this.name;
  }
}
```

```graphql file=apps/docs/content/samples/deprecated-wrapper/generated/schema.graphql
type User {
  name: String @deprecated(reason: "Not supported externally any more")
}
```

Adapted from Grats' [Deprecated](https://grats.capt.dev/docs/resolvers/deprecated) page (MIT).
