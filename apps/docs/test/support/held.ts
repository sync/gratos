// The docs schema with one field held: its resolver never finishes (for every value, or only where
// `holds` says), and records how it ended in the probe (src/services/Probe.ts), so a test can see
// what a resolver sees when its request is aborted (docs/plan.html F5).
import { Effect } from "effect";
import { defaultFieldResolver, isObjectType } from "graphql";
import type { GraphQLResolveInfo, GraphQLSchema } from "graphql";

import { getSchema } from "../../src/generated/schema.ts";
import { endOf, Probe } from "../../src/services/Probe.ts";

/**
 * A new docs schema whose `typeName.fieldName` runs until it is interrupted, probed as such, where
 * `holds` (default: everywhere) says; elsewhere it resolves as usual.
 */
export const heldSchema = (
  typeName: string,
  fieldName: string,
  holds: (info: GraphQLResolveInfo) => boolean = () => true,
): GraphQLSchema => {
  const schema = getSchema();
  const type = schema.getType(typeName);
  const field = isObjectType(type) ? type.getFields()[fieldName] : undefined;
  if (field === undefined) {
    throw new Error(`The docs schema has no ${typeName}.${fieldName}`);
  }
  const resolve = field.resolve ?? defaultFieldResolver;
  field.resolve = (source, args, context, info) =>
    holds(info)
      ? Effect.onExit(Effect.never, (exit) =>
          Effect.gen(function* () {
            const probe = yield* Probe;
            yield* probe.record({ field: `${typeName}.${fieldName}`, end: endOf(exit) });
          }),
        )
      : resolve(source, args, context, info);
  return schema;
};
