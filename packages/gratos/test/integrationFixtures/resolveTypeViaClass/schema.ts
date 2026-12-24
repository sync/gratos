import DefaultNodeClass from "./index.js";
import type { GratosSchema } from "grats";
import { node as queryNodeResolver, Guest as GuestClass, ThisNameGetsIgnored as RenamedNodeClass, User as UserClass } from "./index.js";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `interface GqlNode {
  id: ID
}

type DefaultNode implements GqlNode {
  id: ID
}

type Guest implements GqlNode {
  id: ID
}

type Query {
  node(id: ID!): GqlNode
}

type RenamedNode implements GqlNode {
  id: ID
}

type User implements GqlNode {
  id: ID
}
`,
        fields: {
            "Query.node": {
                resolve(_source, args) {
                    return queryNodeResolver(args);
                }
            }
        },
        resolveType: {
            GqlNode: resolveType
        }
    };
}
const typeNameMap = new Map();
typeNameMap.set(DefaultNodeClass, "DefaultNode");
typeNameMap.set(GuestClass, "Guest");
typeNameMap.set(RenamedNodeClass, "RenamedNode");
typeNameMap.set(UserClass, "User");
function resolveType(obj: any): string {
    if (typeof obj.__typename === "string") {
        return obj.__typename;
    }
    let prototype = Object.getPrototypeOf(obj);
    while (prototype) {
        const name = typeNameMap.get(prototype.constructor);
        if (name != null) {
            return name;
        }
        prototype = Object.getPrototypeOf(prototype);
    }
    throw new Error("Cannot find type name.");
}
