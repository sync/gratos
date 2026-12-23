import type { GratosSchema } from "grats";
import { someType as querySomeTypeResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  someType: SomeType
}

type SomeType {
  someName(greeting: String!): String
}
`,
        fields: {
            "Query.someType": {
                resolve() {
                    return querySomeTypeResolver();
                }
            },
            "SomeType.someName": {
                resolve(source, args, context) {
                    return source.someOtherName(args, context);
                }
            }
        }
    };
}
