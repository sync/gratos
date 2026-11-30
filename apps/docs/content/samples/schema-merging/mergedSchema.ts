import { writeFileSync } from "node:fs";

import { mergeSchemas } from "@graphql-tools/schema";
import { lexicographicSortSchema, printSchema } from "graphql";

import { getSchema } from "./generated/schema.ts"; // Gratos' generated schema file
import { legacySchema } from "./legacySchema.ts";

/**
 * Merges the legacy and Gratos (new) schemas into a single schema for use at
 * runtime. Run directly (`node mergedSchema.ts`), it also sorts the schema and
 * writes it to disk, next to this module; a server that imports `schema` writes
 * nothing.
 */

export const schema = mergeSchemas({
  schemas: [legacySchema, getSchema()],
});

if (import.meta.main) {
  // Sort the schema to ensure stable output when written to disk
  const SDL = printSchema(lexicographicSortSchema(schema));
  writeFileSync(new URL("mergedSchema.graphql", import.meta.url), SDL);
}
