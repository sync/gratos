import type { GratosField, GratosSchema } from "gratos";

import { requiresRole } from "./directives.ts";
import type { Ctx, Role } from "./directives.ts";

// The schema with the `resolve` function of every field annotated with `@assert` wrapped. The given
// schema is not changed: serve the one this returns.
export function applyRolePermissions(schema: GratosSchema): GratosSchema {
  const fields: Record<string, GratosField> = { ...schema.fields };
  // Annotations are keyed by coordinate: "Query.getAllUsers" for a field.
  for (const [coordinate, annotations] of Object.entries(schema.directives ?? {})) {
    const assert = annotations.find((annotation) => annotation.name === "assert");
    if (assert === undefined) {
      continue;
    }
    const field = fields[coordinate];
    // A plain property has no resolver: read it from its source.
    const name = coordinate.slice(coordinate.indexOf(".") + 1);
    const resolve = field?.resolve ?? ((source) => source[name]);
    fields[coordinate] = {
      ...field,
      resolve: (source, args, context: Ctx, info) => {
        requiresRole(assert.args as { is: Role }, context);
        return resolve(source, args, context, info);
      },
    };
  }
  return { ...schema, fields };
}
