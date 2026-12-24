// The docs schema with one field held: its resolver never finishes (for every value, or only where
// `holds` says), and records how it ended in the probe (src/services/Probe.ts), so a test can see
// what a resolver sees when its request is aborted (docs/plan.html F5).
import { Effect } from "effect";
import type { GqlInfo, GratosSchema } from "gratos-server";

import { getSchema } from "../../src/generated/schema.ts";
import { endOf, Probe } from "../../src/services/Probe.ts";
import { withResolver } from "./schema.ts";

/**
 * A new docs schema whose `typeName.fieldName` runs until it is interrupted, probed as such, where
 * `holds` (default: everywhere) says; elsewhere it resolves as usual.
 */
export const heldSchema = (
  typeName: string,
  fieldName: string,
  holds: (info: GqlInfo) => boolean = () => true,
): GratosSchema =>
  withResolver(
    getSchema(),
    `${typeName}.${fieldName}`,
    (resolve) => (source, args, context, info) =>
      holds(info)
        ? Effect.onExit(Effect.never, (exit) =>
            Effect.gen(function* () {
              const probe = yield* Probe;
              yield* probe.record({ field: `${typeName}.${fieldName}`, end: endOf(exit) });
            }),
          )
        : resolve(source, args, context, info),
  );
