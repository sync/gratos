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
import type { IResolvers } from "@graphql-tools/utils";
import { User as queryMeResolver, path as queryPathResolver } from "./InfoResolverMap";
export function getResolverMap(): IResolvers {
    return {
        Query: {
            me(_source, _args, _context, info) {
                return queryMeResolver.me(info);
            },
            path(_source, _args, _context, info) {
                return queryPathResolver(info);
            }
        },
        User: {
            name(source, _args, _context, info) {
                return source.name(info);
            }
        }
    };
}
```