import { defaultFieldResolver, GraphQLObjectType } from "graphql";
import type { GraphQLSchema } from "graphql";

import { requiresRole } from "./directives.ts";
import type { Ctx, Role } from "./directives.ts";

/** A directive annotation, as Gratos writes it in a field's `extensions`. */
type Annotation = { name: string; args: { is: Role } };

// Wraps the `resolve` function of every field annotated with `@assert`.
export function applyRolePermissions(schema: GraphQLSchema): GraphQLSchema {
  for (const type of Object.values(schema.getTypeMap())) {
    if (!(type instanceof GraphQLObjectType)) {
      continue;
    }
    for (const field of Object.values(type.getFields())) {
      const annotations = field.extensions.gratos as { directives?: Annotation[] } | undefined;
      const assert = annotations?.directives?.find((directive) => directive.name === "assert");
      if (assert === undefined) {
        continue;
      }
      const originalResolve = field.resolve ?? defaultFieldResolver;
      field.resolve = (source, args, context: Ctx, info) => {
        requiresRole(assert.args, context);
        return originalResolve(source, args, context, info);
      };
    }
  }
  return schema;
}
