import type { GratosSchema } from "grats";
import { firstHundredIntegers as queryFirstHundredIntegersResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type FirstHundredIntegersConnection {
  edges: [FirstHundredIntegersEdge!]
  pageInfo: FirstHundredIntegersPageInfo
}

type FirstHundredIntegersEdge {
  cursor: String
  node: Int
}

type FirstHundredIntegersPageInfo {
  endCursor: String
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
}

type Query {
  firstHundredIntegers(after: String, first: Int): FirstHundredIntegersConnection
}
`,
        fields: {
            "Query.firstHundredIntegers": {
                resolve(_source, args) {
                    return queryFirstHundredIntegersResolver(args);
                }
            }
        }
    };
}
