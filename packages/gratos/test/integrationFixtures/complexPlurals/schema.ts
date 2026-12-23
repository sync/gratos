import type { GratosSchema } from "grats";
import { arrayOfArrayOfPromises as queryArrayOfArrayOfPromisesResolver, arrayOfPromises as queryArrayOfPromisesResolver, asyncIterableOfArrayOfPromises as queryAsyncIterableOfArrayOfPromisesResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  arrayOfArrayOfPromises: [[String!]!]
  arrayOfPromises: [String!]
  asyncIterableOfArrayOfPromises: [[String!]!]
}
`,
        fields: {
            "Query.arrayOfArrayOfPromises": {
                resolve() {
                    return queryArrayOfArrayOfPromisesResolver();
                }
            },
            "Query.arrayOfPromises": {
                resolve() {
                    return queryArrayOfPromisesResolver();
                }
            },
            "Query.asyncIterableOfArrayOfPromises": {
                resolve() {
                    return queryAsyncIterableOfArrayOfPromisesResolver();
                }
            }
        }
    };
}
