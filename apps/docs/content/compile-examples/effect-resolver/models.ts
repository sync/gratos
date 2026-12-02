import type { ID, Float } from "gratos";
import { Context, Effect, Schema } from "effect";

/** An order, as the store keeps it. */
interface OrderRow {
  readonly id: string;
  readonly total: number;
}

/** The order store: a service, so a test provides its own. */
export class Orders extends Context.Service<
  Orders,
  { readonly byId: (id: string) => Effect.Effect<OrderRow | undefined> }
>()("sample/Orders") {}

/** The typed failure of a lookup that finds nothing. */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

/** @gqlType */
export class Order {
  /** @gqlField */
  readonly id: ID;
  /** @gqlField */
  readonly total: Float;

  constructor(row: OrderRow) {
    this.id = row.id;
    this.total = row.total;
  }
}

/** One order, by its id. @gqlQueryField */
export function order(id: ID): Effect.Effect<Order, NotFound, Orders> {
  return Effect.gen(function* () {
    const orders = yield* Orders;
    const row = yield* orders.byId(id);
    if (row === undefined) {
      return yield* new NotFound({ id });
    }
    return new Order(row);
  });
}
