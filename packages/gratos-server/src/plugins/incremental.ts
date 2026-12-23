// incremental(): `@defer` and `@stream` (docs/plan.html M4b, D2). Gratos does not add these
// directives itself, so the plugin adds GraphQLDeferDirective and GraphQLStreamDirective, the ones
// the schema lacks, to it at startup (onServer + replaceSchema). Once the schema has them, the
// core runs queries through the incremental executor of the negotiated format (plain `execute()`
// throws on such a schema), and incremental results go out as multipart/mixed in that format:
// deferSpec=20220824 (`legacyExecuteIncrementally`, the default) or incrementalSpec=v0.2
// (`experimentalExecuteIncrementally`, graphql 17's own, which runs a field selected both deferred
// and not once).
//
// - @defer and @stream on mutation operations get a validation error (400): the core runs
//   NoIncrementalMutationsRule on every schema that declares either directive, so the rule holds
//   even for a schema that already had them without this plugin.
// - A subscription always runs through graphql-js `subscribe()`.
import { GraphQLDeferDirective, GraphQLSchema, GraphQLStreamDirective } from "graphql";

import type { Plugin } from "../core/types.ts";

/** The schema with @defer and @stream added (the same schema when it already has both). */
export const withIncrementalDirectives = (schema: GraphQLSchema): GraphQLSchema => {
  const missing = [GraphQLDeferDirective, GraphQLStreamDirective].filter(
    (directive) => schema.getDirective(directive.name) === undefined,
  );
  if (missing.length === 0) {
    return schema;
  }
  const config = schema.toConfig();
  return new GraphQLSchema({ ...config, directives: [...config.directives, ...missing] });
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
