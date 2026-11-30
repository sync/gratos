// The docs schema with two fields made to fail, for the recordings of errors below the root of
// an incremental payload: Page.readingTime always, and Section.text for the second section of a
// list only. Every other field resolves as usual, through the same server and plugins.
import { isObjectType } from "graphql";
import type { GraphQLFieldResolver, GraphQLSchema } from "graphql";

import { getSchema } from "../../src/generated/schema.ts";

/** The message every made-to-fail field throws (maskErrors() masks it on the wire). */
export const FAILURE = "made to fail by test/support/failing.ts";

const replace = (
  schema: GraphQLSchema,
  typeName: string,
  fieldName: string,
  wrap: (resolve: GraphQLFieldResolver<unknown, unknown>) => GraphQLFieldResolver<unknown, unknown>,
) => {
  const type = schema.getType(typeName);
  const field = isObjectType(type) ? type.getFields()[fieldName] : undefined;
  if (field?.resolve === undefined) {
    throw new Error(`The docs schema has no resolver for ${typeName}.${fieldName}`);
  }
  field.resolve = wrap(field.resolve);
};

/** A new docs schema whose Page.readingTime and second Section.text fail. */
export const failingSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(schema, "Page", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  replace(schema, "Section", "text", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > text.
    if (info.path.prev?.key === 1) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  return schema;
};
