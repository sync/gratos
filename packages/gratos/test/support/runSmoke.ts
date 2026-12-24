// Run by test/cli.test.ts under plain Node: imports a copy of test/smoke/query.ts (its path is the
// argument), runs a query on the generated schema with the server's engine, and prints the result
// as JSON.
import { pathToFileURL } from "node:url";

import { Predicate } from "effect";
import { graphql } from "graphql";

import { buildEngineSchema } from "../../../gratos-server/src/engine/schema.ts";
import type { GratosSchema } from "../../src/compiler/Types.ts";

const isSmoke = (value: unknown): value is { readonly schema: GratosSchema } =>
  Predicate.hasProperty(value, "schema");

const smoke: unknown = await import(pathToFileURL(process.argv[2] ?? "").href);
if (!isSmoke(smoke)) {
  throw new Error("query.ts exports no schema");
}
const result = await graphql({
  schema: buildEngineSchema(smoke.schema),
  source: "{ orders { id quantity customer { id name joinedAt } } }",
});
process.stdout.write(JSON.stringify(result));
