# killsParentOnExceptionReturnsNull/index.ts

## Input

```ts title="killsParentOnExceptionReturnsNull/index.ts"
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
    // @ts-ignore
    return null;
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
      "message": "Cannot return null for non-nullable field User.alwaysThrowsKillsParentOnException.",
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