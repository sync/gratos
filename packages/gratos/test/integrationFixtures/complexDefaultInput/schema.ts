import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `input SomeObj {
  a: String!
}

type Query {
  hello(someObj: SomeObj! = { a: "Sup" }): String
}
`,
        fields: {
            "Query.hello": {
                resolve(_source, args) {
                    return queryHelloResolver(args);
                }
            }
        }
    };
}
