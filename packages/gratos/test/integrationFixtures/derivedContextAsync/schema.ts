import type { GratosSchema } from "grats";
import { User as queryCurrentUserResolver, derived, hello as queryHelloResolver, user as queryUserResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  currentUser: User
  hello: String
  user: User
}

type User {
  greeting: String
  name: String
}
`,
        fields: {
            "Query.currentUser": {
                async resolve() {
                    return queryCurrentUserResolver.currentUser(await derived());
                }
            },
            "Query.hello": {
                async resolve() {
                    return queryHelloResolver(await derived());
                }
            },
            "Query.user": {
                async resolve() {
                    return queryUserResolver(await derived());
                }
            },
            "User.greeting": {
                async resolve(source) {
                    return source.greeting(await derived());
                }
            }
        }
    };
}
