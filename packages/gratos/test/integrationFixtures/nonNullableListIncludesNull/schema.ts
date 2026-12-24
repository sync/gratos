import type { GratosSchema } from "grats";
import { someList as querySomeListResolver, someListOfLists as querySomeListOfListsResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  someList: [String!]
  someListOfLists: [[String!]!]
}
`,
        fields: {
            "Query.someList": {
                resolve() {
                    return querySomeListResolver();
                }
            },
            "Query.someListOfLists": {
                resolve() {
                    return querySomeListOfListsResolver();
                }
            }
        }
    };
}
