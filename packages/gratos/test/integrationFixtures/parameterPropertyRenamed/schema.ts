import type { GratosSchema } from "grats";
import { me as queryMeResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  me: User
}

type User {
  hello: String
}
`,
        fields: {
            "Query.me": {
                resolve() {
                    return queryMeResolver();
                }
            },
            "User.hello": {
                resolve(source) {
                    return source.NOT_THIS;
                }
            }
        }
    };
}
