import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `type Query {
  hello(greeting: String! = "Hello"): String
}
`,
        fields: {
            "Query.hello": {
                resolve(_source, args) {
                    return queryHelloResolver(args.greeting);
                }
            }
        }
    };
}
