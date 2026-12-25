# generics/argumentsAreMaterializedBeforeTheReturnType.ts

## Input

```ts title="generics/argumentsAreMaterializedBeforeTheReturnType.ts"
// Both inputs are named `UserIdFilter`. The first one met is kept: that of the argument.

/** @gqlScalar */
export type User = string;

/** @gqlScalar */
export type UserId = string;

/** @gqlInput */
type IdFilter<T> = {
  value: T;
};

/** @gqlInput */
type Filter<T> = {
  other: T;
};

/** @gqlType */
class Page<T> {
  /** @gqlField */
  items(args: { filter?: Filter<T> | null }): T[] {
    return args.filter == null ? [] : [args.filter.other];
  }
}

/** @gqlQueryField */
export function page(args: { filter?: IdFilter<User> | null }): Page<UserId> {
  return new Page<UserId>();
}
```

## Output

### SDL

```graphql
scalar User

scalar UserId

input UserIdFilter {
  value: User!
}

type Query {
  page(filter: UserIdFilter): UserIdPage
}

type UserIdPage {
  items(filter: UserIdFilter): [UserId!]
}
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import { type User as UserInternal, type UserId as UserIdInternal, page as queryPageResolver } from "./argumentsAreMaterializedBeforeTheReturnType";
export type SchemaConfig = {
    scalars: {
        User: GqlScalar<UserInternal>;
        UserId: GqlScalar<UserIdInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar User

scalar UserId

input UserIdFilter {
  value: User!
}

type Query {
  page(filter: UserIdFilter): UserIdPage
}

type UserIdPage {
  items(filter: UserIdFilter): [UserId!]
}
`,
        fields: {
            "Query.page": {
                resolve(_source, args) {
                    return queryPageResolver(args);
                }
            },
            "UserIdPage.items": {
                resolve(source, args) {
                    return source.items(args);
                }
            }
        },
        scalars: {
            User: config.scalars.User,
            UserId: config.scalars.UserId
        }
    };
}
```