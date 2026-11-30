// The fixture schema (test/support/fixtures.ts: the docs schema with the converter's fixture types)
// with fields made to fail, for the recordings of errors in incremental payloads.
// failingSchema(): FixturePage.readingTime always, and FixtureSection.text for the second section of a list
// only, each a field error (the schema's fields are nullable on the wire: @semanticNonNull).
// failedFragmentSchema(): FixturePage.readingTime made truly non-null, and failing, so its deferred
// fragment fails as a whole (graphql 17's completed[].errors; the 2022 format's data: null).
// lateFailureSchema(): the same, failing only after a while, so that a sibling fragment's data
// comes first.
// abstractFailureSchema(): Query.node non-null too, and FixturePage.body slow, so that a fragment that
// reads the page through the node fails above it, before a sibling's data comes.
// failedStreamSchema(): the second section's heading non-null and failing, so FixturePage.sections'
// stream fails mid-way; and so does the changelog's, its third edge's cursor failing.
// nullItemSchema(): FixturePage.sections' items nullable, and the second section's heading non-null and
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

import { fixtureSchema } from "./fixtures.ts";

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
    throw new Error(`The fixture schema has no resolver for ${typeName}.${fieldName}`);
  }
  field.resolve = wrap(field.resolve);
};

/** A new fixture schema whose FixturePage.readingTime and second FixtureSection.text fail. */
export const failingSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  replace(schema, "FixturePage", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  replace(schema, "FixtureSection", "text", (resolve) => (source, args, context, info) => {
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
    throw new Error(`The fixture schema has no nullable ${typeName}.${fieldName}`);
  }
  field.type = new GraphQLNonNull(field.type);
};

/**
 * A new fixture schema whose FixturePage.readingTime is non-null (String!) and always fails: the deferred
 * fragment that reads it fails as a whole, in a part of its own.
 */
export const failedFragmentSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  replace(schema, "FixturePage", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  nonNull(schema, "FixturePage", "readingTime");
  return schema;
};

/** How long lateFailureSchema()'s FixturePage.readingTime takes to fail. */
const LATE_MS = 200;

/**
 * A new fixture schema whose FixturePage.readingTime is non-null (String!) and fails after LATE_MS: a
 * sibling deferred fragment that reads the same page without it (siblingsQuery,
 * test/relay/siblings.ts) arrives first, then the fragment that reads it fails.
 */
export const lateFailureSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  replace(
    schema,
    "FixturePage",
    "readingTime",
    () => () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error(FAILURE));
        }, LATE_MS);
      }),
  );
  nonNull(schema, "FixturePage", "readingTime");
  return schema;
};

/**
 * A new fixture schema whose Query.node and FixturePage.readingTime are non-null, whose FixturePage.readingTime
 * fails at once, and whose FixturePage.body takes LATE_MS: in abstractQuery (test/relay/abstract.ts), the
 * fragment that reads the page through Query.node fails as a whole (the null reaches the node,
 * then the fragment), with nothing of the node sent, and then the sibling that reads the page's
 * body arrives.
 */
export const abstractFailureSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  replace(schema, "FixturePage", "readingTime", () => () => {
    throw new Error(FAILURE);
  });
  replace(
    schema,
    "FixturePage",
    "body",
    (resolve) => (source, args, context, info) =>
      new Promise((resolved) => {
        setTimeout(() => {
          resolved(resolve(source, args, context, info));
        }, LATE_MS);
      }),
  );
  nonNull(schema, "FixturePage", "readingTime");
  nonNull(schema, "Query", "node");
  return schema;
};

/**
 * A new fixture schema whose FixtureSection.detail is non-null (String!) and fails for the first section of
 * a list: the detail fragment deferred inside that streamed item fails, in the same part as the
 * item itself (graphql-js runs the item's deferred work as it completes the item), and the other
 * items and their details still come.
 */
export const failedDetailSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  replace(schema, "FixtureSection", "detail", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > detail.
    if (info.path.prev?.key === 0) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "FixtureSection", "detail");
  return schema;
};

/**
 * A new fixture schema whose FixtureSection.heading is non-null (String!) and fails for the second
 * section of a list, and whose ChangelogEntryEdge.cursor is non-null and fails for the changelog's
 * third edge: each item's null reaches its list's non-null item, so the stream (the sections', or
 * the changelog's @stream_connection) fails mid-way, its list keeping the items that came before,
 * and the response still ends with hasNext: false.
 */
export const failedStreamSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  replace(schema, "FixtureSection", "heading", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > heading.
    if (info.path.prev?.key === 1) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "FixtureSection", "heading");
  replace(schema, "ChangelogEntryEdge", "cursor", (resolve) => (source, args, context, info) => {
    // info.path: changelog > edges > index > cursor. The first edge is in the initial payload
    // (initial_count: 1), the second streamed, and the third fails.
    if (info.path.prev?.key === 2) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "ChangelogEntryEdge", "cursor");
  return schema;
};

/**
 * A new fixture schema whose FixturePage.sections holds nullable items ([FixtureSection]) and whose FixtureSection.heading
 * is non-null (String!) and fails for the second section of a list: that item is null, with its
 * field error, between two objects.
 */
export const nullItemSchema = (): GraphQLSchema => {
  const schema = fixtureSchema();
  const page = schema.getType("FixturePage");
  const sections = isObjectType(page) ? page.getFields()["sections"] : undefined;
  if (
    sections === undefined ||
    !isListType(sections.type) ||
    !isNonNullType(sections.type.ofType)
  ) {
    throw new Error("The fixture schema has no FixturePage.sections of non-null items");
  }
  sections.type = new GraphQLList(sections.type.ofType.ofType);
  replace(schema, "FixtureSection", "heading", (resolve) => (source, args, context, info) => {
    // info.path: ... > sections > index > heading.
    if (info.path.prev?.key === 1) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  });
  nonNull(schema, "FixtureSection", "heading");
  return schema;
};
