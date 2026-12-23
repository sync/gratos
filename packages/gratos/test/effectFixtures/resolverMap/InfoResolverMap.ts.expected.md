# resolverMap/InfoResolverMap.ts

## Input

```ts title="resolverMap/InfoResolverMap.ts"
// { "EXPERIMENTAL__emitResolverMap": true }
import type { GqlInfo } from "../../../Types";

/**
 * A resolver that takes `GqlInfo` works in a resolver map: a function, a method and a static
 * method.
 */
/** @gqlQueryField */
export function path(info: GqlInfo): string {
  return info.fieldName;
}

/** @gqlType */
export class User {
  /** @gqlField */
  name(info: GqlInfo): string {
    return info.fieldName;
  }

  /** @gqlQueryField */
  static me(info: GqlInfo): User {
    return new User();
  }
}
```

## Output

### SDL

```graphql
type Query {
  me: User
  path: String
}

type User {
  name: String
}
```

### TypeScript

```ts
import { GraphQLSchema, GraphQLObjectType, GraphQLString } from "graphql";
import { User as queryMeResolver, path as queryPathResolver } from "./InfoResolverMap";
export function getSchema(): GraphQLSchema {
    const UserType: GraphQLObjectType = new GraphQLObjectType({
        name: "User",
        fields() {
            return {
                name: {
                    name: "name",
                    type: GraphQLString,
                    resolve(source, _args, _context, info) {
                        return source.name(info);
                    }
                }
            };
        }
    });
    const QueryType: GraphQLObjectType = new GraphQLObjectType({
        name: "Query",
        fields() {
            return {
                me: {
                    name: "me",
                    type: UserType,
                    resolve(_source, _args, _context, info) {
                        return queryMeResolver.me(info);
                    }
                },
                path: {
                    name: "path",
                    type: GraphQLString,
                    resolve(_source, _args, _context, info) {
                        return queryPathResolver(info);
                    }
                }
            };
        }
    });
    return new GraphQLSchema({
        query: QueryType,
        types: [QueryType, UserType]
    });
}
```