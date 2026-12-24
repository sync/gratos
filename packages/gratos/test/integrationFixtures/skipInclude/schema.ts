import type { GratosSchema } from "grats";
import { greeting as queryGreetingResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `directive @CustomDirective on FIELD

type Query {
  greeting: String
}
`,
        fields: {
            "Query.greeting": {
                resolve() {
                    return queryGreetingResolver();
                }
            }
        }
    };
}
