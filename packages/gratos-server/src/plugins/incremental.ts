// incremental(): `@defer` and `@stream` (docs/plan.html M4b, D2). Gratos does not add these
// directives itself, so the plugin adds the ones the schema lacks at startup (onServer +
// replaceSchema). Once the schema has them, the core runs queries with incremental delivery, and
// incremental results go out as multipart/mixed in the negotiated format: incrementalSpec=v0.2 (the
// default) or incrementalSpec=relay.
//
// - @defer and @stream on mutation operations get a validation error (400): the core runs
//   NoIncrementalMutationsRule on every schema that declares either directive, so the rule holds
//   even for a schema that already had them without this plugin.
// - In a subscription they change nothing: each event is one whole result.
import type { Plugin } from "../core/types.ts";
import type { GratosSchema } from "../engine/gratosSchema.ts";
import { addIncrementalDirectives } from "../engine/incremental.ts";
import { assertGratosSchema } from "../engine/schema.ts";

/** The schema with @defer and @stream added (the same schema when it already has both). */
export const withIncrementalDirectives = (schema: GratosSchema): GratosSchema => {
  assertGratosSchema(schema);
  const typeDefs = addIncrementalDirectives(schema.typeDefs);
  return typeDefs === schema.typeDefs ? schema : { ...schema, typeDefs };
};

export const incremental = (): Plugin => ({
  name: "incremental",
  onServer: ({ schema, control }) => {
    const next = withIncrementalDirectives(schema);
    if (next !== schema) {
      control.replaceSchema(next);
    }
  },
});
