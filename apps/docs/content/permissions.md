# Permissions

One common challenge of implementing an API is enforcing permissions. For example, users may only be allowed to read or modify some data, based on their role, on whether they own the data, or on other factors.

Three approaches work well with Gratos:

- [Viewer context](#viewer-context): pass the user into the data layer, and enforce permissions there.
- [Permission directives](#permission-directives): annotate fields with the permissions they require, with GraphQL directives, and enforce them in the GraphQL layer.
- [Permission tokens with derived contexts](#permission-tokens-with-derived-contexts): use TypeScript types and Gratos' derived contexts to enforce permissions in a type-safe way.

## Viewer context

When you can, enforce permissions as close to the data source as possible, _not_ in the GraphQL layer. Your privacy rules then apply however the data is accessed, through GraphQL or any other way.

One highly effective pattern is an object that represents the user making the request (often called "ViewerContext" or "VC"). Every database fetch that requires permissions takes one of these objects as an argument, and enforces the permissions at that layer: it uses the object's properties to determine whether the data can be read or updated, and throws an error if not. [Derived contexts](/docs/context#derived-context-values) make it easy to get such an object.

```ts file=apps/docs/content/samples/permissions-viewer-context/getUserById.ts
/**
 * This object can be derived from the request/cookies/etc.
 * @gqlContext */
type VC = {
  role: Role;
  userId: string | null;
};

/** @gqlQueryField */
export function getUserById(vc: VC, userId: string): User {
  return queryForUser(vc, userId);
}

// Separate function somewhere in your data layer
function queryForUser(vc: VC, userId: string): User {
  if (vc.role !== "ADMIN" && vc.userId !== userId) {
    throw new Error("You do not have permission to access this user.");
  }
  return db.queryUserById(userId);
}

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

type Role = "ADMIN" | "USER";

declare const db: { queryUserById(userId: string): User };
```

```graphql file=apps/docs/content/samples/permissions-viewer-context/generated/schema.graphql
type Query {
  getUserById(userId: String!): User
}

type User {
  name: String
}
```

The `VC` object can also be passed through model constructors, so that you don't pass it explicitly through every field resolver:

```ts file=apps/docs/content/samples/permissions-viewer-context-models/User.ts
/** @gqlType */
class User {
  private vc: VC;

  constructor(vc: VC /* ... other fields */) {
    this.vc = vc;
  }

  /** @gqlField */
  post(): Post {
    return new Post(this.vc);
  }
}

/** @gqlType */
class Post {
  private vc: VC;

  constructor(vc: VC /* ... other fields */) {
    this.vc = vc;
  }

  /** @gqlField */
  title(): string {
    return readPostTitle(this.vc);
  }
}

/** @gqlContext */
type VC = { userId: string | null };

declare function readPostTitle(vc: VC): string;
```

```graphql file=apps/docs/content/samples/permissions-viewer-context-models/generated/schema.graphql
type Post {
  title: String
}

type User {
  post: Post
}
```

## Permission directives

If you do enforce permissions in the GraphQL layer, one approach is to annotate fields with the permissions they require, using [directives](https://graphql.org/learn/queries/#directives), and to wrap the fields' resolvers with permission checks.

The permission requirements are then visible in your generated GraphQL schema. Clients may find it useful to know which permissions a field requires, but sometimes permissions are not meant to be public knowledge, so consider whether this suits your use case.

Schema directives are not exposed through GraphQL introspection, so clients that read the schema that way do not see them.

Each restricted field is annotated like this:

```ts file=apps/docs/content/samples/permissions-directives/getAllUsers.ts
/**
 * @gqlQueryField
 * @gqlAnnotate assert(is: ADMIN)
 */
export function getAllUsers(): User[] {
  return db.queryAllUsers();
}

/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

declare const db: { queryAllUsers(): User[] };
```

```graphql file=apps/docs/content/samples/permissions-directives/generated/schema.graphql
"""Indicates that a field require the specified roles to access."""
directive @assert(is: Role!) on FIELD_DEFINITION

enum Role {
  ADMIN
  GUEST
  USER
}

type Query {
  getAllUsers: [User!] @assert(is: ADMIN)
}

type User {
  name: String
}
```

The directive, the role enum and the context, with the function that checks the directive:

```ts file=apps/docs/content/samples/permissions-directives/directives.ts
import { GraphQLError } from "graphql";

/** @gqlContext */
export type Ctx = {
  role: Role;
};

/** @gqlEnum */
export type Role = "ADMIN" | "USER" | "GUEST";

/**
 * Indicates that a field require the specified roles to access.
 * @gqlDirective assert on FIELD_DEFINITION
 */
export function requiresRole(args: { is: Role }, context: Ctx): void {
  if (args.is !== context.role) {
    // Using `GraphQLError` here ensures `maskErrors()` does not mask the error.
    throw new GraphQLError("You do not have permission to access this field.");
  }
}
```

Then, once the schema is created, wrap each field annotated with the directive in a function that first checks the permission. The schema `getSchema()` returns is plain data: loop over its `directives` (see [Directive annotations](/docs/directive-annotations#schema-directive-annotations-at-runtime)), and replace those entries in its `fields`. A plain property has no entry in `fields`, so its wrapper reads the property itself.

```ts file=apps/docs/content/samples/permissions-directives/applyRolePermissions.ts
import type { GratosField, GratosSchema } from "gratos";

import { requiresRole } from "./directives.ts";
import type { Ctx, Role } from "./directives.ts";

// The schema with the `resolve` function of every field annotated with `@assert` wrapped. The given
// schema is not changed: serve the one this returns.
export function applyRolePermissions(schema: GratosSchema): GratosSchema {
  const fields: Record<string, GratosField> = { ...schema.fields };
  // Annotations are keyed by coordinate: "Query.getAllUsers" for a field.
  for (const [coordinate, annotations] of Object.entries(schema.directives ?? {})) {
    const assert = annotations.find((annotation) => annotation.name === "assert");
    if (assert === undefined) {
      continue;
    }
    const field = fields[coordinate];
    // A plain property has no resolver: read it from its source.
    const name = coordinate.slice(coordinate.indexOf(".") + 1);
    const resolve = field?.resolve ?? ((source) => source[name]);
    fields[coordinate] = {
      ...field,
      resolve: (source, args, context: Ctx, info) => {
        requiresRole(assert.args as { is: Role }, context);
        return resolve(source, args, context, info);
      },
    };
  }
  return { ...schema, fields };
}
```

Serve the schema it returns, not the one you gave it, which stays unguarded: `createServer({ schema: applyRolePermissions(getSchema()) })`.

If your resolvers return Effects, wrap the guarded schema: `effectSchema(applyRolePermissions(getSchema()), options)`.

An annotation guards the field it is on. On an interface's field, it guards nothing: annotate the field on each type that implements the interface. A function field over an interface (`@gqlField` on a function whose first parameter is the interface) puts its annotations on those types' fields for you.

> **Upgrading from Gratos 0.9 or earlier?** Rewrite the wrapper as above. One that reads `extensions.gratos.directives` from a graphql-js schema (in `onReady`, in a validation rule, or through a resolver's `info`) now gets an error when it reads an annotated element, so that it cannot pass by finding nothing. After the upgrade, check that a user without the role is refused.

## Permission tokens with derived contexts

Gratos' [derived contexts](/docs/context#derived-context-values) can implement a "permission tokens" pattern, in which a permission token is a special object that represents that its bearer has a given permission.

### Assert tokens

A derived context type can make a field throw when the user lacks the required permissions. Gratos calls the derived context function as part of the field's execution, so if it throws, the field fails with that error, and access is refused.

The `AssertAdminToken` type, its derived context function, and a field restricted by it:

```ts file=apps/docs/content/samples/permissions-assert-tokens/adminCheck.ts
/**
 * The main GraphQL context object, derived from the request/cookies.
 * @gqlContext
 */
type Ctx = {
  isAdmin: boolean;
};

// Use "branded types" to ensure nobody else can construct an AdminToken.
// https://egghead.io/blog/using-branded-types-in-typescript
type AdminToken = "AdminToken" & { __brand: "AdminToken" };

type AssertAdminToken = AdminToken;

/**
 * @gqlContext
 */
export function adminCheck(ctx: Ctx): AssertAdminToken {
  if (!ctx.isAdmin) {
    throw new Error("You do not have permission to access this field");
  }
  return "AdminToken" as AdminToken;
}

/**
 * This field will throw for any user that is not an admin. This is enabled
 * simply by adding an argument typed as `AssertAdminToken`, even if it's
 * unused.
 *
 * @gqlQueryField */
export function someField(_admin: AssertAdminToken): string {
  return "You must be an admin!";
}
```

```graphql file=apps/docs/content/samples/permissions-assert-tokens/generated/schema.graphql
type Query {
  """
  This field will throw for any user that is not an admin. This is enabled
  simply by adding an argument typed as `AssertAdminToken`, even if it's
  unused.
  """
  someField: String
}
```

### Maybe tokens

Permission tokens can also be used like the viewer context above: the permission token is a required parameter deep in the data layer.

Define a "maybe" derived context type, which is either the permission token, or `null` when the user lacks the required permissions. The field resolver then decides how to handle a user who lacks them, and the permission check is still always performed _before_ the data layer is reached.

The two token approaches can also be combined!

```ts file=apps/docs/content/samples/permissions-maybe-tokens/maybeAdminToken.ts
/** @gqlContext */
type Ctx = {
  isAdmin: boolean;
};

type AdminToken = "AdminToken" & { __brand: "AdminToken" };

type MaybeAdminToken = AdminToken | null;

/**
 * @gqlContext
 */
export function maybeAdminToken(ctx: Ctx): MaybeAdminToken {
  if (ctx.isAdmin) {
    return "AdminToken" as AdminToken;
  }
  return null;
}

/** @gqlQueryField */
export function someField(admin: MaybeAdminToken): string | null {
  // TypeScript ensures we somehow handle the case where `admin` is null before
  // calling into the data layer.
  if (admin == null) {
    return null;
  }
  return someDataLayerFunction(admin);
}

function someDataLayerFunction(admin: AdminToken) {
  return "Here is your data";
}
```

```graphql file=apps/docs/content/samples/permissions-maybe-tokens/generated/schema.graphql
type Query {
  someField: String
}
```
