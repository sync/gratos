# Arguments

Any resolver parameter typed with a valid GraphQL type is a GraphQL argument. Gratos generates the argument's definition from the parameter's type and name.

```ts file=apps/docs/content/samples/arguments-positional/MyType.ts
/** @gqlType */
class MyType {
  /** @gqlField */
  myField(greeting: string): string {
    return `${greeting} World`;
  }
}
```

```graphql file=apps/docs/content/samples/arguments-positional/generated/schema.graphql
type MyType {
  myField(greeting: String!): String
}
```

## Functional style fields

In a functional style field, _the source object must always be the first argument_, so GraphQL arguments come after it.

```ts file=apps/docs/content/samples/arguments-functional/greeting.ts
/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

/** @gqlField */
export function greeting(user: User, salutation: string): string {
  return `${salutation} ${user.name}`;
}
```

```graphql file=apps/docs/content/samples/arguments-functional/generated/schema.graphql
type User {
  greeting(salutation: String!): String
  name: String
}
```

## Default values

A TypeScript default value is the argument's default value in the schema. The default value must be expressible as a GraphQL literal.

```ts file=apps/docs/content/samples/arguments-default/MyClass.ts
/** @gqlType */
class MyClass {
  /** @gqlField */
  myField(greeting: string = "Hello"): string {
    return `${greeting} World`;
  }
}
```

```graphql file=apps/docs/content/samples/arguments-default/generated/schema.graphql
type MyClass {
  myField(greeting: String! = "Hello"): String
}
```

## Deprecated arguments

An optional argument can be marked `@deprecated` with the `@deprecated` JSDoc tag:

```ts file=apps/docs/content/samples/arguments-deprecated/MyClass.ts
/** @gqlType */
class MyClass {
  /** @gqlField */
  myField(
    /** @deprecated Unused! */
    greeting?: string | null,
  ): string {
    return `Hello World`;
  }
}
```

```graphql file=apps/docs/content/samples/arguments-deprecated/generated/schema.graphql
type MyClass {
  myField(greeting: String @deprecated(reason: "Unused!")): String
}
```

## Nullable arguments

When an argument is nullable in your GraphQL schema, `graphql-js` may pass an explicit `null` (when the query passes an explicit null), or leave the argument undefined (when the query omits it, or passes it a variable the operation was not given).

So Gratos requires an argument that is either nullable (`someArg: T | null`) or optional (`someArg?: T`) to be _both_ nullable and optional: `someArg?: T | null`. That way your resolver handles both cases.

The one exception is an argument with a default value: a parameter with a default is optional, and it may stay non-nullable.

```ts file=apps/docs/content/samples/arguments-optional-default/greeting.ts
/** @gqlQueryField */
export function greeting(name: string = "Max"): string {
  return `Hello, ${name}`;
}
```

```graphql file=apps/docs/content/samples/arguments-optional-default/generated/schema.graphql
type Query {
  greeting(name: String! = "Max"): String
}
```

The `name` argument is non-nullable in the schema: a query may not pass an explicit `null`, and when it omits the argument, the default value is used.

## Object-map style fields

To match the `graphql-js` resolver signature more closely, you may also define your arguments as a single object parameter. It may be in any position, but may not be combined with positional GraphQL arguments. _It is not the recommended style, but it is fully supported_.

```ts file=apps/docs/content/samples/arguments-object-map/MyType.ts
/** @gqlType */
class MyType {
  /** @gqlField */
  myField(args: { greeting: string }): string {
    return `${args.greeting} World`;
  }
}
```

```graphql file=apps/docs/content/samples/arguments-object-map/generated/schema.graphql
type MyType {
  myField(greeting: String!): String
}
```

In this style, define default values with the `=` operator, destructuring. You must destructure in the parameter list, not in the function body:

```ts file=apps/docs/content/samples/arguments-object-default/MyClass.ts
/** @gqlType */
class MyClass {
  /** @gqlField */
  myField({ greeting = "Hello" }: { greeting: string }): string {
    return `${greeting} World`;
  }
}
```

```graphql file=apps/docs/content/samples/arguments-object-default/generated/schema.graphql
type MyClass {
  myField(greeting: String! = "Hello"): String
}
```

As with positional arguments, an object-map argument can be marked `@deprecated` with the `@deprecated` JSDoc tag. It must be optional, so, as above, it must accept `null` too:

```ts file=apps/docs/content/samples/arguments-object-deprecated/MyClass.ts
/** @gqlType */
class MyClass {
  /** @gqlField */
  myField(_: {
    /** @deprecated Unused! */
    greeting?: string | null;
  }): string {
    return `Hello World`;
  }
}
```

```graphql file=apps/docs/content/samples/arguments-object-deprecated/generated/schema.graphql
type MyClass {
  myField(greeting: String @deprecated(reason: "Unused!")): String
}
```

Adapted from Grats' [Arguments](https://grats.capt.dev/docs/docblock-tags/arguments) page (MIT).
