# customScalarDefault/index.ts

## Input

```ts title="customScalarDefault/index.ts"
import type { SchemaConfig } from "./schema.js";

/**
 * An amount in cents. The client sends dollars.
 * @gqlScalar
 */
export type Dollars = number;

/** @gqlInput */
type Prices = { prices: Dollars[] };

// A default is already the value the resolver works with: `parseValue` must not convert it.
/** @gqlQueryField */
export function cents(amount: Dollars = 500): string {
  return `${amount} cents`;
}

/** @gqlQueryField */
export function total(of: Prices = { prices: [100, 250] }): string {
  return `${of.prices.reduce((sum, price) => sum + price, 0)} cents`;
}

export const schemaConfig: SchemaConfig = {
  scalars: {
    Dollars: {
      parseValue: (value) => Number(value) * 100,
    },
  },
};

export const query = /* GraphQL */ `
  query ($given: Dollars) {
    cents
    omitted: cents(amount: $given)
    literal: cents(amount: 5)
    total
    totalOf: total(of: { prices: [1, 2] })
  }
`;
```

## Output

### Query Result

```json
{
  "data": {
    "cents": "500 cents",
    "omitted": "500 cents",
    "literal": "500 cents",
    "total": "350 cents",
    "totalOf": "300 cents"
  }
}
```