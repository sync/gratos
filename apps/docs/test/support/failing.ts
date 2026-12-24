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
import type { GratosResolver, GratosSchema } from "gratos-server";
import { Kind } from "graphql";

import { fixtureSchema } from "./fixtures.ts";
import { withFieldDefinition, withResolver } from "./schema.ts";

/** The message every made-to-fail field throws (maskErrors() masks it on the wire). */
export const FAILURE = "made to fail by test/support/failing.ts";

/** A new fixture schema whose FixturePage.readingTime and second FixtureSection.text fail. */
export const failingSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  schema = withResolver(schema, "FixturePage.readingTime", failWhere());
  // info.path: ... > sections > index > text.
  schema = withResolver(
    schema,
    "FixtureSection.text",
    failWhere((info) => info.path.prev?.key === 1),
  );
  return schema;
};

/** Makes a field truly non-null, so its error nulls the deferred fragment it is in. */
const nonNull = (schema: GratosSchema, coordinate: string): GratosSchema =>
  withFieldDefinition(schema, coordinate, (field) => {
    if (field.type.kind === Kind.NON_NULL_TYPE) {
      throw new Error(`The fixture schema has no nullable ${coordinate}`);
    }
    return { ...field, type: { kind: Kind.NON_NULL_TYPE, type: field.type } };
  });

/** A resolver that fails where `fails` says (default: everywhere), and else resolves as usual. */
const failWhere =
  (fails: (info: Parameters<GratosResolver>[3]) => boolean = () => true) =>
  (resolve: GratosResolver): GratosResolver =>
  (source, args, context, info) => {
    if (fails(info)) {
      throw new Error(FAILURE);
    }
    return resolve(source, args, context, info);
  };

/**
 * A new fixture schema whose FixturePage.readingTime is non-null (String!) and always fails: the deferred
 * fragment that reads it fails as a whole, in a part of its own.
 */
export const failedFragmentSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  schema = withResolver(schema, "FixturePage.readingTime", failWhere());
  schema = nonNull(schema, "FixturePage.readingTime");
  return schema;
};

/** How long lateFailureSchema()'s FixturePage.readingTime takes to fail. */
const LATE_MS = 200;

/**
 * A new fixture schema whose FixturePage.readingTime is non-null (String!) and fails after LATE_MS: a
 * sibling deferred fragment that reads the same page without it (siblingsQuery,
 * test/relay/siblings.ts) arrives first, then the fragment that reads it fails.
 */
export const lateFailureSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  schema = withResolver(
    schema,
    "FixturePage.readingTime",
    () => () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error(FAILURE));
        }, LATE_MS);
      }),
  );
  schema = nonNull(schema, "FixturePage.readingTime");
  return schema;
};

/**
 * A new fixture schema whose Query.node and FixturePage.readingTime are non-null, whose FixturePage.readingTime
 * fails at once, and whose FixturePage.body takes LATE_MS: in abstractQuery (test/relay/abstract.ts), the
 * fragment that reads the page through Query.node fails as a whole (the null reaches the node,
 * then the fragment), with nothing of the node sent, and then the sibling that reads the page's
 * body arrives.
 */
export const abstractFailureSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  schema = withResolver(schema, "FixturePage.readingTime", failWhere());
  schema = withResolver(
    schema,
    "FixturePage.body",
    (resolve) => (source, args, context, info) =>
      new Promise((resolved) => {
        setTimeout(() => {
          resolved(resolve(source, args, context, info));
        }, LATE_MS);
      }),
  );
  schema = nonNull(schema, "FixturePage.readingTime");
  schema = nonNull(schema, "Query.node");
  return schema;
};

/**
 * A new fixture schema whose FixtureSection.detail is non-null (String!) and fails for the first section of
 * a list: the detail fragment deferred inside that streamed item fails, in the same part as the
 * item itself (graphql-js runs the item's deferred work as it completes the item), and the other
 * items and their details still come.
 */
export const failedDetailSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  // info.path: ... > sections > index > detail.
  schema = withResolver(
    schema,
    "FixtureSection.detail",
    failWhere((info) => info.path.prev?.key === 0),
  );
  schema = nonNull(schema, "FixtureSection.detail");
  return schema;
};

/**
 * A new fixture schema whose FixtureSection.heading is non-null (String!) and fails for the second
 * section of a list, and whose ChangelogEntryEdge.cursor is non-null and fails for the changelog's
 * third edge: each item's null reaches its list's non-null item, so the stream (the sections', or
 * the changelog's @stream_connection) fails mid-way, its list keeping the items that came before,
 * and the response still ends with hasNext: false.
 */
export const failedStreamSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  // info.path: ... > sections > index > heading.
  schema = withResolver(
    schema,
    "FixtureSection.heading",
    failWhere((info) => info.path.prev?.key === 1),
  );
  schema = nonNull(schema, "FixtureSection.heading");
  // info.path: changelog > edges > index > cursor. The first edge is in the initial payload
  // (initial_count: 1), the second streamed, and the third fails.
  schema = withResolver(
    schema,
    "ChangelogEntryEdge.cursor",
    failWhere((info) => info.path.prev?.key === 2),
  );
  schema = nonNull(schema, "ChangelogEntryEdge.cursor");
  return schema;
};

/**
 * A new fixture schema whose FixturePage.sections holds nullable items ([FixtureSection]) and whose FixtureSection.heading
 * is non-null (String!) and fails for the second section of a list: that item is null, with its
 * field error, between two objects.
 */
export const nullItemSchema = (): GratosSchema => {
  let schema = fixtureSchema();
  schema = withFieldDefinition(schema, "FixturePage.sections", (field) => {
    if (field.type.kind !== Kind.LIST_TYPE || field.type.type.kind !== Kind.NON_NULL_TYPE) {
      throw new Error("The fixture schema has no FixturePage.sections of non-null items");
    }
    return { ...field, type: { ...field.type, type: field.type.type.type } };
  });
  // info.path: ... > sections > index > heading.
  schema = withResolver(
    schema,
    "FixtureSection.heading",
    failWhere((info) => info.path.prev?.key === 1),
  );
  schema = nonNull(schema, "FixtureSection.heading");
  return schema;
};
