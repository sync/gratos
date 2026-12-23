import type { GratosSchema } from "grats";
import { colorName as queryColorNameResolver, currentPriority as queryCurrentPriorityResolver, favoriteColor as queryFavoriteColorResolver } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `enum Color {
  blue
  green
  red
}

enum Priority {
  high
  low
  medium
}

type Query {
  colorName(color: Color!): String
  currentPriority: Priority
  favoriteColor: Color
}
`,
        fields: {
            "Query.colorName": {
                resolve(_source, args) {
                    return queryColorNameResolver(args.color);
                }
            },
            "Query.currentPriority": {
                resolve() {
                    return queryCurrentPriorityResolver();
                }
            },
            "Query.favoriteColor": {
                resolve() {
                    return queryFavoriteColorResolver();
                }
            }
        }
    };
}
