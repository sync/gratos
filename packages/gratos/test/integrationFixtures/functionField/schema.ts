import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  hello: String
}
`,
        fields: {
            "Query.hello": {
                resolve() {
                    return queryHelloResolver();
                }
            }
        }
    };
}
