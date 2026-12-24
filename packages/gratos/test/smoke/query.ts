// The smoke schema with its scalar's config, as an app calls it. test/cli.test.ts typechecks it after the
// CLI generated ./schema.ts, and runs a query on it (test/support/runSmoke.ts).
import { Predicate } from "effect";

import { getSchema } from "./schema.ts";

export const schema = getSchema({
  scalars: {
    DateTime: {
      serialize: (value) => (Predicate.isDate(value) ? value.toISOString() : String(value)),
    },
  },
});
