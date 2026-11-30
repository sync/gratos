// The docs schema with fields made to fail, for the recordings of errors in incremental payloads.
// failingSchema(): DemoPage.readingTime always, and DemoSection.text for the second section of a list
// only, each a field error (the docs schema's fields are nullable on the wire: @semanticNonNull).
// failedFragmentSchema(): DemoPage.readingTime made truly non-null, and failing, so its deferred
// fragment fails as a whole (graphql 17's completed[].errors; the 2022 format's data: null).
// lateFailureSchema(): the same, failing only after a while, so that a sibling fragment's data
// comes first.
// abstractFailureSchema(): Query.node non-null too, and DemoPage.body slow, so that a fragment that
// reads the page through the node fails above it, before a sibling's data comes.
// failedStreamSchema(): the second section's heading non-null and failing, so DemoPage.sections'
// stream fails mid-way.
// nullItemSchema(): DemoPage.sections' items nullable, and the second section's heading non-null and
// failing, so a streamed list holds a null item between two objects.
// Every other field resolves as usual, through the same server and plugins.
import {
  GraphQLList,
  GraphQLNonNull,
  isListType,
  isNonNullType,
  isNullableType,
  isObjectType,
} from "graphql";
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

/** A new docs schema whose DemoPage.readingTime and second DemoSection.text fail. */
export const failingSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(schema, "DemoPage", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  replace(schema, "DemoSection", "text", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > text.
    if (info.path.prev?.key === 1) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  return schema;
};

/** Makes `typeName.fieldName` truly non-null, so its error nulls the deferred fragment it is in. */
const nonNull = (schema: GraphQLSchema, typeName: string, fieldName: string): void => {
  const type = schema.getType(typeName);
  const field = isObjectType(type) ? type.getFields()[fieldName] : undefined;
  if (field === undefined || !isNullableType(field.type)) {
    throw new Error(`The docs schema has no nullable ${typeName}.${fieldName}`);
  }
  field.type = new GraphQLNonNull(field.type);
};

/**
 * A new docs schema whose DemoPage.readingTime is non-null (String!) and always fails: the deferred
 * fragment that reads it fails as a whole, in a part of its own.
 */
export const failedFragmentSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(schema, "DemoPage", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  nonNull(schema, "DemoPage", "readingTime");
  return schema;
};

/** How long lateFailureSchema()'s DemoPage.readingTime takes to fail. */
const LATE_MS = 200;

/**
 * A new docs schema whose DemoPage.readingTime is non-null (String!) and fails after LATE_MS: a
 * sibling deferred fragment that reads the same page without it (siblingsQuery,
 * test/relay/siblings.ts) arrives first, then the fragment that reads it fails.
 */
export const lateFailureSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(
    schema,
    "DemoPage",
    "readingTime",
    () => () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error(FAILURE));
        }, LATE_MS);
      }),
  );
  nonNull(schema, "DemoPage", "readingTime");
  return schema;
};

/**
 * A new docs schema whose Query.node and DemoPage.readingTime are non-null, whose DemoPage.readingTime
 * fails at once, and whose DemoPage.body takes LATE_MS: in abstractQuery (test/relay/abstract.ts), the
 * fragment that reads the page through Query.node fails as a whole (the null reaches the node,
 * then the fragment), with nothing of the node sent, and then the sibling that reads the page's
 * body arrives.
 */
export const abstractFailureSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(schema, "DemoPage", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  replace(
    schema,
    "DemoPage",
    "body",
    (resolve) => (source, args, context, info) =>
      new Promise((resolved) => {
        setTimeout(() => {
          resolved(resolve(source, args, context, info));
        }, LATE_MS);
      }),
  );
  nonNull(schema, "DemoPage", "readingTime");
  nonNull(schema, "Query", "node");
  return schema;
};

/**
 * A new docs schema whose DemoSection.detail is non-null (String!) and fails for the first section of
 * a list: the detail fragment deferred inside that streamed item fails, in the same part as the
 * item itself (graphql-js runs the item's deferred work as it completes the item), and the other
 * items and their details still come.
 */
export const failedDetailSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(schema, "DemoSection", "detail", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > detail.
    if (info.path.prev?.key === 0) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "DemoSection", "detail");
  return schema;
};

/**
 * A new docs schema whose DemoSection.heading is non-null (String!) and fails for the second section
 * of a list: that item's null reaches the list's non-null item, so the stream fails mid-way, its
 * list keeping the items that came before, and the response still ends with hasNext: false.
 */
export const failedStreamSchema = (): GraphQLSchema => {
  const schema = getSchema();
  replace(schema, "DemoSection", "heading", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > heading.
    if (info.path.prev?.key === 1) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "DemoSection", "heading");
  return schema;
};

/**
 * A new docs schema whose DemoPage.sections holds nullable items ([DemoSection]) and whose DemoSection.heading
 * is non-null (String!) and fails for the second section of a list: that item is null, with its
 * field error, between two objects.
 */
export const nullItemSchema = (): GraphQLSchema => {
  const schema = getSchema();
  const page = schema.getType("DemoPage");
  const sections = isObjectType(page) ? page.getFields()["sections"] : undefined;
  if (
    sections === undefined ||
    !isListType(sections.type) ||
    !isNonNullType(sections.type.ofType)
  ) {
    throw new Error("The docs schema has no DemoPage.sections of non-null items");
  }
  sections.type = new GraphQLList(sections.type.ofType.ofType);
  replace(schema, "DemoSection", "heading", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > heading.
    if (info.path.prev?.key === 1) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "DemoSection", "heading");
  return schema;
};
