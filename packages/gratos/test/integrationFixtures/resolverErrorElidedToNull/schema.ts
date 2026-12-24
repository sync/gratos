import type { GratosSchema } from "grats";
import { alwaysThrows as queryAlwaysThrowsResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  alwaysThrows: String
}
`,
        fields: {
            "Query.alwaysThrows": {
                resolve() {
                    return queryAlwaysThrowsResolver();
                }
            }
        }
    };
}
