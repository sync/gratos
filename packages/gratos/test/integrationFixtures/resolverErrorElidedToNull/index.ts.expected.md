# resolverErrorElidedToNull/index.ts

## Input

```ts title="resolverErrorElidedToNull/index.ts"
/** @gqlQueryField */
export function alwaysThrows(): string {
  throw new Error("This should null out the field");
}

export const query = `
  query {
    alwaysThrows
  }
`;
```

## Output

### Query Result

```json
{
  "data": {
    "alwaysThrows": null
  },
  "errors": [
    {
      "message": "This should null out the field",
      "path": [
        "alwaysThrows"
      ],
      "extensions": {
        "coordinate": "Query.alwaysThrows"
      }
    }
  ]
}
```