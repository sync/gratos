import type { GratosSchema, GqlScalar } from "grats";
import { type Dollars as DollarsInternal, cents as queryCentsResolver, total as queryTotalResolver } from "./index.js";
export type SchemaConfig = {
    scalars: {
        Dollars: GqlScalar<DollarsInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `"""An amount in cents. The client sends dollars."""
scalar Dollars

input Prices {
  prices: [Dollars!]!
}

type Query {
  cents(amount: Dollars! = 500): String
  total(of: Prices! = { prices: [100, 250] }): String
}
`,
        fields: {
            "Query.cents": {
                resolve(_source, args) {
                    return queryCentsResolver(args.amount);
                }
            },
            "Query.total": {
                resolve(_source, args) {
                    return queryTotalResolver(args.of);
                }
            }
        },
        scalars: {
            Dollars: config.scalars.Dollars
        }
    };
}
