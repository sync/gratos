# Stub getting-started

Stub text about getting-started.

## First part

More.

```ts file=apps/docs/content/samples/first-type/User.ts
/** The user who is signed in. @gqlQueryField */
export function viewer(): User {
  return new User("Ada", 36);
}
```

```graphql file=apps/docs/content/samples/first-type/generated/schema.graphql
type Query {
  """
  The user who is signed in.
  """
  viewer: User
}
```
