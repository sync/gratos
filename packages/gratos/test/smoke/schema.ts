import type { GratosSchema, GqlScalar } from "gratos";
import type { DateTime as DateTimeInternal } from "./models/DateTime.ts";
import { orders as queryOrdersResolver } from "./models/Order.ts";
export type SchemaConfig = {
    scalars: {
        DateTime: GqlScalar<DateTimeInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `"""An instant, serialized as an ISO 8601 string."""
scalar DateTime

type Order {
  customer: User
  id: String
  quantity: Int
}

type Query {
  orders: [Order!]
}

type User {
  id: ID
  joinedAt: DateTime
  name: String
}
`,
        fields: {
            "Query.orders": {
                resolve() {
                    return queryOrdersResolver();
                }
            }
        },
        scalars: {
            DateTime: config.scalars.DateTime
        }
    };
}
