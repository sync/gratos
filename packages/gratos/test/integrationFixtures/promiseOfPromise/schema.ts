import type { GratosSchema } from "grats";
import { promiseOfPromise as queryPromiseOfPromiseResolver, promiseOfPromisePromise as queryPromiseOfPromisePromiseResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  promiseOfPromise: String
  promiseOfPromisePromise: String
}
`,
        fields: {
            "Query.promiseOfPromise": {
                resolve() {
                    return queryPromiseOfPromiseResolver();
                }
            },
            "Query.promiseOfPromisePromise": {
                resolve() {
                    return queryPromiseOfPromisePromiseResolver();
                }
            }
        }
    };
}
