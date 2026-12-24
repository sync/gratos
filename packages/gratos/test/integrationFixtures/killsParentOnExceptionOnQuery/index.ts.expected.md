# killsParentOnExceptionOnQuery/index.ts

## Input

```ts title="killsParentOnExceptionOnQuery/index.ts"
/**
 * @gqlQueryField
 * @killsParentOnException
 */
export function alwaysThrowsKillsParentOnException(): string {
  throw new Error("This error should kill Query");
}

/** @gqlQueryField */
export function hello(): string {
  return "Hello World";
}

export const query = `
  query {
    alwaysThrowsKillsParentOnException
    hello
  }
`;
```

## Output

### Query Result

```json
{
  "data": null,
  "errors": [
    {
      "message": "This error should kill Query",
      "path": [
        "alwaysThrowsKillsParentOnException"
      ],
      "extensions": {
        "coordinate": "Query.alwaysThrowsKillsParentOnException"
      }
    }
  ]
}
```