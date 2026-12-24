import type { GratosSchema } from "grats";
import { goodBye as queryGoodByeResolver, hello as queryHelloResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  goodBye: String @deprecated
  hello: String @deprecated(reason: "For reasons")
}
`,
        fields: {
            "Query.goodBye": {
                resolve() {
                    return queryGoodByeResolver();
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
