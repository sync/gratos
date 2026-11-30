// The docs schema with one field held: its resolver never finishes, and records how it ended in
// the probe (src/services/Probe.ts), so a test can see what a resolver sees when its request is
// aborted (docs/plan.html F5).
import { Effect } from "effect";
import { isObjectType } from "graphql";
import type { GraphQLSchema } from "graphql";

import { getSchema } from "../../src/generated/schema.ts";
import { endOf, Probe } from "../../src/services/Probe.ts";

/** A new docs schema whose `typeName.fieldName` runs until it is interrupted, probed as such. */
export const heldSchema = (typeName: string, fieldName: string): GraphQLSchema => {
  const schema = getSchema();
  const type = schema.getType(typeName);
  const field = isObjectType(type) ? type.getFields()[fieldName] : undefined;
  if (field === undefined) {
    throw new Error(`The docs schema has no ${typeName}.${fieldName}`);
  }
  field.resolve = () =>
    Effect.onExit(Effect.never, (exit) =>
      Effect.gen(function* () {
        const probe = yield* Probe;
        yield* probe.record({ field: `${typeName}.${fieldName}`, end: endOf(exit) });
      }),
    );
  return schema;
};
