# nonNullableListIncludesNull/index.ts

## Input

```ts title="nonNullableListIncludesNull/index.ts"
/** @gqlQueryField */
export function someList(): string[] {
  // @ts-ignore
  return ["a", null, "b"];
}

/** @gqlQueryField */
export function someListOfLists(): string[][] {
  // @ts-ignore
  return [["a"], ["b", null, "c"]];
}

export const query = `
  query {
    someList
    someListOfLists
  }
`;
```

## Output

### Query Result

```json
{
  "data": {
    "someList": null,
    "someListOfLists": null
  },
  "errors": [
    {
      "message": "Cannot return null for non-nullable field Query.someList.",
      "path": [
        "someList",
        1
      ],
      "extensions": {
        "coordinate": "Query.someList"
      }
    },
    {
      "message": "Cannot return null for non-nullable field Query.someListOfLists.",
      "path": [
        "someListOfLists",
        1,
        1
      ],
      "extensions": {
        "coordinate": "Query.someListOfLists"
      }
    }
  ]
}
```