import type { GratosSchema, GqlScalar } from "grats";
import { type CustomScalar as CustomScalarInternal, hello as queryHelloResolver } from "./index.js";
export type SchemaConfig = {
    scalars: {
        CustomScalar: GqlScalar<CustomScalarInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar CustomScalar

type Query {
  hello(custom: CustomScalar!): CustomScalar
}
`,
        fields: {
            "Query.hello": {
                resolve(_source, args) {
                    return queryHelloResolver(args.custom);
                }
            }
        },
        scalars: {
            CustomScalar: config.scalars.CustomScalar
        }
    };
}
