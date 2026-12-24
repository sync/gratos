import type { GratosSchema } from "grats";
import { alwaysThrowsKillsParentOnException as queryAlwaysThrowsKillsParentOnExceptionResolver, hello as queryHelloResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  alwaysThrowsKillsParentOnException: String!
  hello: String
}
`,
        fields: {
            "Query.alwaysThrowsKillsParentOnException": {
                resolve() {
                    return queryAlwaysThrowsKillsParentOnExceptionResolver();
                }
            },
            "Query.hello": {
                resolve() {
                    return queryHelloResolver();
                }
            }
        }
    };
}
