# killsParentOnException/index.ts

## Input

```ts title="killsParentOnException/index.ts"
/** @gqlQueryField */
export function me(): User {
  return new User();
}

/** @gqlType */
class User {
  /**
   * @gqlField
   * @killsParentOnException
   */
  alwaysThrowsKillsParentOnException(): string {
    throw new Error("This error should kill User");
  }
}

export const query = `
  query {
    me {
      alwaysThrowsKillsParentOnException
    }
  }
`;
```

## Output

### Query Result

```json
{
  "data": {
    "me": null
  },
  "errors": [
    {
      "message": "This error should kill User",
      "path": [
        "me",
        "alwaysThrowsKillsParentOnException"
      ],
      "extensions": {
        "coordinate": "User.alwaysThrowsKillsParentOnException"
      }
    }
  ]
}
```