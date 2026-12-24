// Changes a generated schema for a test: a GratosSchema is plain data, so each gives a copy.
import type { GratosResolver, GratosSchema } from "gratos-server";
import { Kind, parse, print, visit } from "graphql";
import type { FieldDefinitionNode } from "graphql";

/** `schema` with the resolver of `coordinate` made from its current one (a plain property's reads it). */
export const withResolver = (
  schema: GratosSchema,
  coordinate: string,
  wrap: (current: GratosResolver) => GratosResolver,
): GratosSchema => {
  const field = schema.fields[coordinate];
  // The server refuses a coordinate the schema's SDL lacks.
  const property = coordinate.slice(coordinate.indexOf(".") + 1);
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each type has its own fields.
  const read: GratosResolver = (source: Readonly<Record<string, unknown>>) => source[property];
  const resolve = wrap(field?.resolve ?? read);
  return { ...schema, fields: { ...schema.fields, [coordinate]: { ...field, resolve } } };
};

/** `schema` with the SDL definition of the field at `coordinate` changed. */
export const withFieldDefinition = (
  schema: GratosSchema,
  coordinate: string,
  change: (field: FieldDefinitionNode) => FieldDefinitionNode,
): GratosSchema => {
  let changed = false;
  const document = visit(parse(schema.typeDefs), {
    [Kind.OBJECT_TYPE_DEFINITION]: (type) => ({
      ...type,
      fields: type.fields?.map((field) => {
        if (`${type.name.value}.${field.name.value}` !== coordinate) {
          return field;
        }
        changed = true;
        return change(field);
      }),
    }),
  });
  if (!changed) {
    throw new Error(`The schema has no ${coordinate}`);
  }
  return { ...schema, typeDefs: print(document) };
};
