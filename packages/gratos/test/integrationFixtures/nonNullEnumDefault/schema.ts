import type { GratosSchema } from "grats";
import { hello as queryHelloResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum GreetingOptions {
  Greetings
  Hello
  Sup
}

type Query {
  hello(greeting: GreetingOptions! = Greetings): String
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
