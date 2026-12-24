// Builds what the engine (gqqql) runs from a GratosSchema: the SDL's types, and beside them the
// app's resolvers, type resolvers and scalar functions, by schema coordinate.
//
// `@semanticNonNull` is checked here, on the value a field finally has (after the Effect layer, or
// any other wrapper of `fields`, has run): a null one is a field error. The check is synchronous
// and awaits only a promise. On a subscription it covers each event's value, never the source.
import { Kind } from "@dblechoc/gqqql/ast";
import type { ConstValue, TypeRef } from "@dblechoc/gqqql/ast";
import { isSyntaxError, syntaxLocation } from "@dblechoc/gqqql/errors";
import type {
  AbstractResolver,
  Arguments,
  FieldResolver,
  ResolverField,
} from "@dblechoc/gqqql/execution";
import type { ExecutionIntegrationOptions } from "@dblechoc/gqqql/execution/internal";
import { parseSchemaCoordinate } from "@dblechoc/gqqql/query-parser";
import { createGraphQL } from "@dblechoc/gqqql/runtime";
import { resolveCoordinate } from "@dblechoc/gqqql/schema";
import type { Field, Schema, SourceSchema } from "@dblechoc/gqqql/schema";
import { selectDirectives } from "@dblechoc/gqqql/schema/internal";
import { parseSchemaExtension } from "@dblechoc/gqqql/schema-parser";
import type { ScalarHooks } from "@dblechoc/gqqql/values";

import type { GratosResolver, GratosSchema } from "./gratosSchema.ts";
import { fieldInfo } from "./info.ts";
import type { Frame } from "./info.ts";
import { isPromiseLike } from "./promise.ts";
import { defaultLiterals, scalarHooks } from "./scalars.ts";

/**
 * The engine, with incremental delivery on for every schema: it also collects a list resolved as an
 * AsyncIterable. A schema that declares neither @defer nor @stream has neither.
 */
export const engine = createGraphQL({ features: { incrementalDelivery: true } });

/** An execution's options, as the engine takes them. */
export type EngineRequest = ExecutionIntegrationOptions<Frame>;

// oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each field has its own arguments.
type Resolver = FieldResolver<unknown, Record<string, unknown>, Frame>;

/** What the engine runs, for one GratosSchema. */
export interface EngineSchema {
  readonly schema: Schema;
  /** Whether the SDL declares @defer or @stream (`incremental()` adds them). */
  readonly incremental: boolean;
  readonly scalars: ReadonlyMap<string, ScalarHooks>;
  readonly resolvers: Readonly<Record<string, Resolver>>;
  readonly subscribeResolvers: Readonly<Record<string, Resolver>>;
  readonly abstractResolvers: Readonly<Record<string, AbstractResolver<Frame>>>;
}

const SEMANTIC_NON_NULL = "semanticNonNull";
const NON_NULL_MESSAGE = "Cannot return null for semantically non-nullable field.";

/** A copy of an argument's lists and input objects, which have no prototype. A custom scalar's own value stays as it is. */
// oxlint-disable-next-line quality/no-unknown-returns -- the value it is given.
const ownValue = (schema: Schema, type: TypeRef, value: unknown): unknown => {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  switch (type.kind) {
    case Kind.NonNullType:
      return ownValue(schema, type.type, value);
    case Kind.ListType:
      return Array.isArray(value) ? value.map((item) => ownValue(schema, type.type, item)) : value;
    case Kind.NamedType: {
      const named = schema.types.get(type.name);
      return named?.kind === Kind.InputObjectType ? ownInputs(schema, named.fields, value) : value;
    }
  }
};

const ownInputs = (
  schema: Schema,
  inputs: ReadonlyArray<{ readonly name: string; readonly type: TypeRef }>,
  values: object,
): Arguments => {
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each input has its own type.
  const own: Record<string, unknown> = { __proto__: null, ...values };
  for (const { name, type } of inputs) {
    const value = own[name];
    if (typeof value === "object" && value !== null) {
      own[name] = ownValue(schema, type, value);
    }
  }
  return own;
};

/**
 * The arguments as a resolver receives them, to change as it likes: the engine gives the same
 * objects to the field's resolver for every item of a list.
 */
const ownArguments = ({ schema, definition }: ResolverField, args: Arguments): Arguments =>
  definition.arguments.length === 0 ? {} : ownInputs(schema, definition.arguments, args);

/** The app's resolver as the engine calls it: it receives its own context, and Gratos' info. */
const resolverOf =
  (resolve: GratosResolver): Resolver =>
  (source, args, frame, field) =>
    resolve(source, ownArguments(field, args), frame.context, fieldInfo(field, frame.execution));

/** A field that is a method of its source: the engine's own default would pass it the Frame. */
export const callMethod = (
  // oxlint-disable-next-line typescript/no-unsafe-function-type -- the source's own method.
  method: Function,
  source: unknown,
  args: Arguments,
  frame: Frame,
  field: ResolverField,
  // oxlint-disable-next-line quality/no-unknown-returns -- the engine checks a field's value.
): unknown =>
  // oxlint-disable-next-line quality/no-reflect-apply -- its `this` is the source.
  Reflect.apply(method, source, [
    ownArguments(field, args),
    frame.context,
    fieldInfo(field, frame.execution),
  ]);

/** A field without a resolver: its source's property of that name, called when it is a function. */
export const readProperty: Resolver = (source, args, frame, field) => {
  if ((typeof source !== "object" || source === null) && typeof source !== "function") {
    return undefined;
  }
  // oxlint-disable-next-line quality/no-reflect-get -- a source is any object of the app's.
  const property: unknown = Reflect.get(source, field.name);
  return typeof property === "function"
    ? callMethod(property, source, args, frame, field)
    : property;
};

const assertNonNull = <T>(value: T): T => {
  if (value === null || value === undefined) {
    throw new Error(NON_NULL_MESSAGE);
  }
  return value;
};

const nonNull =
  (resolve: Resolver): Resolver =>
  (source, args, frame, field) => {
    const value = resolve(source, args, frame, field);
    return isPromiseLike(value) ? value.then(assertNonNull) : assertNonNull(value);
  };

const isLevelZero = (value: ConstValue): boolean =>
  value.kind === Kind.List
    ? value.items.some(isLevelZero)
    : value.kind === Kind.Int && Number(value.value) === 0;

/** Whether the field itself (level 0, the default) is marked, and not only a list's items. */
const isSemanticNonNull = (field: Field): boolean => {
  const marker = field.directives.find(({ name }) => name === SEMANTIC_NON_NULL);
  const levels = marker?.arguments.find(({ name }) => name === "levels")?.value;
  return marker !== undefined && (levels === undefined || isLevelZero(levels));
};

const unknownKey = (part: string, key: string, kind: string): TypeError =>
  new TypeError(
    `gratos-server: the schema's ${part} has "${key}", which is not ${kind} in its typeDefs.`,
  );

/** Whether the schema has an element at `coordinate`. The engine throws for a malformed one. */
const hasElement = (schema: Schema, coordinate: string): boolean => {
  try {
    return resolveCoordinate(schema, parseSchemaCoordinate(coordinate)) !== null;
  } catch {
    return false;
  }
};

/** Throws unless `schema` is a GratosSchema: a `GraphQLSchema` is what Gratos 0.9 generated. */
export const assertGratosSchema = (schema: GratosSchema): void => {
  // Checked at run time for a schema.ts generated by an older Gratos.
  const given: Partial<GratosSchema> | null | undefined = schema;
  if (typeof given?.typeDefs !== "string" || typeof (given.fields ?? undefined) !== "object") {
    throw new TypeError(
      "gratos-server: the schema is not a GratosSchema. Run `gratos` again to regenerate schema.ts, and pass what its getSchema() returns.",
    );
  }
};

const INCREMENTAL = new Set(["defer", "stream"]);

/** The directives the SDL itself declares, among @defer and @stream. */
const declaredIncremental = (schema: SourceSchema): ReadonlySet<string> =>
  new Set(
    schema.source.definitions.flatMap((definition) =>
      definition.kind === Kind.DirectiveDefinition && INCREMENTAL.has(definition.name)
        ? [definition.name]
        : [],
    ),
  );

/** The SDL as the engine's schema, without the @defer or @stream it does not declare. */
const parseTypeDefs = (typeDefs: string): Pick<EngineSchema, "schema" | "incremental"> => {
  let built: SourceSchema;
  try {
    // An app may add an `extend type` to its typeDefs, which only this parser reads.
    built = engine.schemaFromSDL(parseSchemaExtension(typeDefs));
  } catch (error) {
    if (isSyntaxError(error)) {
      const { line, column } = syntaxLocation(error);
      throw new Error(`Syntax Error: ${error.message} (typeDefs, ${line}:${column})`, {
        cause: error,
      });
    }
    throw error;
  }
  const errors = engine.validateSchema(built);
  if (errors.length > 0) {
    throw new Error(errors.map(({ message }) => message).join("\n\n"));
  }
  const declared = declaredIncremental(built);
  const names = [...built.directives.keys()].filter(
    (name) => !INCREMENTAL.has(name) || declared.has(name),
  );
  return { schema: selectDirectives(built, names), incremental: declared.size > 0 };
};

/** What the engine runs for `schema`. Throws when it is not valid. */
export const buildEngineSchema = (gratosSchema: GratosSchema): EngineSchema => {
  assertGratosSchema(gratosSchema);
  const { schema, incremental } = parseTypeDefs(gratosSchema.typeDefs);

  const pending = new Set(Object.keys(gratosSchema.fields));
  const resolvers: Record<string, Resolver> = {};
  const subscribeResolvers: Record<string, Resolver> = {};
  const custom = new Set<string>();
  for (const type of schema.types.values()) {
    if (type.kind === Kind.ScalarType && !BUILT_IN_SCALARS.has(type.name)) {
      custom.add(type.name);
    }
    if (type.kind !== Kind.ObjectType && type.kind !== Kind.InterfaceType) {
      continue;
    }
    for (const field of type.fields) {
      const coordinate = `${type.name}.${field.name}`;
      pending.delete(coordinate);
      if (type.kind === Kind.InterfaceType) {
        // Never run: a value's own type has the field that is.
        continue;
      }
      const { resolve, subscribe } = gratosSchema.fields[coordinate] ?? {};
      if (isSemanticNonNull(field)) {
        resolvers[coordinate] = nonNull(resolve === undefined ? readProperty : resolverOf(resolve));
      } else if (resolve !== undefined) {
        resolvers[coordinate] = resolverOf(resolve);
      }
      if (subscribe !== undefined) {
        subscribeResolvers[coordinate] = resolverOf(subscribe);
      }
    }
  }
  for (const coordinate of pending) {
    throw unknownKey("fields", coordinate, "an object type's or an interface's field");
  }

  const abstractResolvers: Record<string, AbstractResolver<Frame>> = {};
  for (const [name, resolveType] of Object.entries(gratosSchema.resolveType ?? {})) {
    const kind = schema.types.get(name)?.kind;
    if (kind !== Kind.InterfaceType && kind !== Kind.UnionType) {
      throw unknownKey("resolveType", name, "an interface or a union");
    }
    abstractResolvers[name] = (value) => resolveType(value);
  }

  for (const name of Object.keys(gratosSchema.scalars ?? {})) {
    if (!custom.has(name)) {
      throw unknownKey("scalars", name, "a custom scalar");
    }
  }
  const defaults = defaultLiterals(schema);
  const scalars = new Map(
    [...custom].map((name) => [
      name,
      scalarHooks(name, gratosSchema.scalars?.[name] ?? {}, defaults),
    ]),
  );

  for (const coordinate of Object.keys(gratosSchema.directives ?? {})) {
    if (!hasElement(schema, coordinate)) {
      throw unknownKey("directives", coordinate, "an element");
    }
  }
  return { schema, incremental, scalars, resolvers, subscribeResolvers, abstractResolvers };
};

const BUILT_IN_SCALARS = new Set(["Int", "Float", "String", "Boolean", "ID"]);
