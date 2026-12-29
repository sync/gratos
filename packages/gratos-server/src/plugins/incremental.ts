// incremental(): `@defer` and `@stream` (docs/plan.html M4b, D2). Gratos does not add these
// directives itself, so the plugin adds the ones the schema lacks at startup (onServer +
// replaceSchema). Once the schema has them, the core runs queries with incremental delivery, and
// incremental results go out as multipart/mixed in the negotiated format: incrementalSpec=v0.2 (the
// default) or incrementalSpec=relay.
//
// - @defer and @stream on mutation operations get a validation error (400): the core runs
//   NoIncrementalMutationsRule on every schema that declares either directive, so the rule holds
//   even for a schema that already had them without this plugin.
// - `maxDeferred` limits how many an operation may use.
// - In a subscription they change nothing: each event is one whole result.
import { gqlError } from "../core/errors.ts";
import type { Plugin } from "../core/types.ts";
import { deferredCount } from "../engine/expanded.ts";
import type { GratosSchema } from "../engine/gratosSchema.ts";
import { addIncrementalDirectives } from "../engine/incremental.ts";
import { assertGratosSchema } from "../engine/schema.ts";

/** The schema with @defer and @stream added (the same schema when it already has both). */
export const withIncrementalDirectives = (schema: GratosSchema): GratosSchema => {
  assertGratosSchema(schema);
  const typeDefs = addIncrementalDirectives(schema.typeDefs);
  return typeDefs === schema.typeDefs ? schema : { ...schema, typeDefs };
};

export interface IncrementalOptions {
  /**
   * The most `@defer` and `@stream` an operation may use, whatever their `if`, those of a fragment
   * counted each time it is spread. More is a 400, `TOO_MANY_DEFERRED`. No limit by default: set
   * one on a server that takes any query.
   */
  readonly maxDeferred?: number | undefined;
}

/** Refuses an operation with more than `limit` `@defer` and `@stream`, counted once for each. */
const limitDeferred = (limit: number): NonNullable<Plugin["onExecute"]> => {
  if (!(Number.isInteger(limit) && limit >= 0)) {
    throw new RangeError(
      `gratos-server: maxDeferred must be a whole number, 0 or more, got ${String(limit)}.`,
    );
  }
  const counts = new WeakMap<object, number>();
  return ({ document, operation, operationKey }) => {
    let count = counts.get(operationKey);
    if (count === undefined) {
      count = deferredCount(document, operation.selectionSet);
      counts.set(operationKey, count);
    }
    if (count > limit) {
      throw gqlError(
        `The operation uses @defer and @stream ${count} times; the limit is ${limit}.`,
        400,
        { code: "TOO_MANY_DEFERRED" },
      );
    }
  };
};

export const incremental = ({ maxDeferred }: IncrementalOptions = {}): Plugin => ({
  name: "incremental",
  onServer: ({ schema, control }) => {
    const next = withIncrementalDirectives(schema);
    if (next !== schema) {
      control.replaceSchema(next);
    }
  },
  ...(maxDeferred === undefined ? null : { onExecute: limitDeferred(maxDeferred) }),
});
