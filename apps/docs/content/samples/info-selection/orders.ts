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
