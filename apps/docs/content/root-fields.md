# Root fields

To define fields on the root types `Query`, `Mutation` or `Subscription`, use these docblock tags:

- `@gqlQueryField`
- `@gqlMutationField`
- `@gqlSubscriptionField`

Put them before a:

- static method;
- function declaration;
- arrow function declaration.

> **TIP:**
> To define fields on other types, see [Fields](/docs/fields).

## Class-based root fields

To keep the root fields that return or change a type with that type's class, define them as static methods of the class:

```ts file=apps/docs/content/samples/root-fields-static/User.ts
/** @gqlType */
export class User {
  /** @gqlField */
  name: string;

  constructor(name: string) {
    this.name = name;
  }

  /** @gqlQueryField */
  static me(): User {
    return new User("Elizabeth");
  }
}
```

```graphql file=apps/docs/content/samples/root-fields-static/generated/schema.graphql
type Query {
  me: User
}

type User {
  name: String
}
```

For more about field resolvers, see [Resolver signature](/docs/resolvers).

## Functional style root fields

If you prefer to avoid classes, **define root fields as named, exported functions**. A function resolver:

- has a return type that matches the field's type;
- is an exported, named function, whose name is the field's name.

### Extending Query

```ts file=apps/docs/content/samples/root-fields-query/userById.ts
const DB: any = {};

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

/** @gqlQueryField */
export function userById(id: string): User {
  return DB.getUserById(id);
}
```

```graphql file=apps/docs/content/samples/root-fields-query/generated/schema.graphql
type Query {
  userById(id: String!): User
}

type User {
  name: String
}
```

### Extending Mutation

```ts file=apps/docs/content/samples/root-fields-mutation/deleteUser.ts
const DB: any = {};

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

/** @gqlMutationField */
export function deleteUser(id: string): boolean {
  return DB.deleteUser(id);
}
```

```graphql file=apps/docs/content/samples/root-fields-mutation/generated/schema.graphql
type Mutation {
  deleteUser(id: String!): Boolean
}

type User {
  name: String
}
```

> **TIP:**
> A field on one of these root types adds the type to your schema. To define a root type explicitly, to add a description say, see [Operation types](/docs/types#operation-types).

A subscription field returns an `AsyncIterable` (see [Subscriptions](/docs/subscriptions)), or, in Gratos, a `Stream.Stream` (see [Effect resolvers](/docs/effect)).

## More field documentation

- [Renaming](/docs/renaming), to expose a field under a name other than its function, property or method's
- [Arguments](/docs/arguments), to define arguments
- [Descriptions](/docs/descriptions), to add descriptions to your fields
- [Field nullability](/docs/nullability), to control the error handling and nullability of a field
- [Deprecated](/docs/deprecated), to deprecate a field

Adapted from Grats' [Root Fields](https://grats.capt.dev/docs/docblock-tags/root-fields) page (MIT).
