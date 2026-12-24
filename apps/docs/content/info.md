# Info

Besides the [arguments](/docs/arguments) and the [context](/docs/context), each resolver method or function may also read the [info](https://graphql.org/learn/execution/#root-fields--resolvers) object. It holds information about the field it resolves: its name, its path in the result and the fields the query selects below it among them. It is mostly used for advanced features, such as optimizations.

Gratos detects every resolver parameter typed with the `GqlInfo` type you import from `gratos`:

```ts file=apps/docs/content/samples/info/greeting.ts
import type { GqlInfo } from "gratos";

/** @gqlQueryField */
export function greeting(info: GqlInfo): string {
  return `Greetings from the ${info.fieldName} field!`;
}
```

```graphql file=apps/docs/content/samples/info/generated/schema.graphql
type Query {
  greeting: String
}
```

> **WARNING:**
> Use the `GqlInfo` that `gratos` exports, not graphql-js's `GraphQLResolveInfo` type. They are different types, and Gratos passes the info object only to a parameter typed with its own.

> **TIP:**
> Unlike `graphql-js`, Gratos does not require the info object to be a specific positional argument of the resolver. Put it anywhere among the field's own parameters, as long as its type is `GqlInfo`. The one fixed position is the parent: a function or static method that defines a field on a type other than `Query`, `Mutation` or `Subscription` takes the parent object first, so its info comes after it.

## What it holds

| Property        | What it is                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------- |
| `fieldName`     | The field's name in the schema, whatever its alias                                              |
| `parentType`    | The name of the type the field is on                                                            |
| `path`          | Where the field is in the result, from the root: `["orders", 0, "total"]`                       |
| `operationType` | `"query"`, `"mutation"` or `"subscription"`                                                     |
| `variables`     | The operation's variables, with their defaults                                                  |
| `signal`        | An `AbortSignal` that aborts once the field's value is no longer needed: the client left, say   |
| `selection`     | The fields selected below this one                                                              |

Pass `info` itself on, not a copy: `{ ...info }` has no `path`, `signal` nor `selection`.

## Load only what the query selects

`info.selection` answers by schema name, across aliases and fragments, and leaves out what `@skip` or `@include` leaves out, and a fragment that cannot apply. On an interface or a union, it has what is asked of any of its types. `has("customer")` says whether a field is selected, and `has("customer", "name")` whether one is below it; `names()` lists the fields selected here, and `at("customer")` gives the selection below one:

```ts file=apps/docs/content/samples/info-selection/orders.ts
import type { GqlInfo } from "gratos";

/** @gqlType */
type Customer = {
  /** @gqlField */
  name: string;
};

/** @gqlType */
type Order = {
  /** @gqlField */
  number: string;
  /** @gqlField */
  customer?: Customer;
};

/** @gqlQueryField */
export async function orders(info: GqlInfo): Promise<Order[]> {
  // The customers are loaded only when the query asks for them.
  return loadOrders({ withCustomers: info.selection.has("customer") });
}

async function loadOrders(options: { withCustomers: boolean }): Promise<Order[]> {
  const customer = options.withCustomers ? { name: "Ada" } : undefined;
  return [{ number: "1", customer }];
}
```

```graphql file=apps/docs/content/samples/info-selection/generated/schema.graphql
type Customer {
  name: String
}

type Order {
  customer: Customer
  number: String
}

type Query {
  orders: [Order!]
}
```

A field behind `@defer` counts as selected: it is asked for, only later.
