# custom_scalars/SpecifiedBy.ts

## Input

```ts title="custom_scalars/SpecifiedBy.ts"
/**
 * @gqlScalar
 * @gqlAnnotate specifiedBy(url: "https://tools.ietf.org/html/rfc4122")
 */
export type UUID = string;
```

## Output

### SDL

```graphql
scalar UUID @specifiedBy(url: "https://tools.ietf.org/html/rfc4122")
```

### TypeScript

```ts
import type { GratosSchema, GqlScalar } from "grats";
import type { UUID as UUIDInternal } from "./SpecifiedBy";
export type SchemaConfig = {
    scalars: {
        UUID: GqlScalar<UUIDInternal>;
    };
};
export function getSchema(config: SchemaConfig): GratosSchema {
    return {
        typeDefs: `scalar UUID @specifiedBy(url: "https://tools.ietf.org/html/rfc4122")
`,
        fields: {},
        scalars: {
            UUID: config.scalars.UUID
        }
    };
}
```