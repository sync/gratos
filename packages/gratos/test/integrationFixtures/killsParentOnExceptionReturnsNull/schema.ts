import type { GratosSchema } from "grats";
import { me as queryMeResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  me: User
}

type User {
  alwaysThrowsKillsParentOnException: String!
}
`,
        fields: {
            "Query.me": {
                resolve() {
                    return queryMeResolver();
                }
            },
            "User.alwaysThrowsKillsParentOnException": {
                resolve(source) {
                    return source.alwaysThrowsKillsParentOnException();
                }
            }
        }
    };
}
