import type { GratosSchema } from "grats";
import { greet as queryGreetResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input Greeting @oneOf {
  name: String
  user: UserPayload
  userId: ID
}

input UserPayload {
  id: ID!
  name: String!
}

type Query {
  greet(greeting: Greeting!): String
}
`,
        fields: {
            "Query.greet": {
                resolve(_source, args) {
                    return queryGreetResolver(args);
                }
            }
        }
    };
}
