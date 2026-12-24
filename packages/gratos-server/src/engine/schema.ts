// Builds the engine's schema (graphql-js') from a GratosSchema: the SDL's types, with the app's
// resolvers, type resolvers and scalar functions put on them.
//
// `@semanticNonNull` is checked here, on the value a field finally has (after the Effect layer, or
// any other wrapper of `fields`, has run): a null one is a field error. The check is synchronous
// and awaits only a promise. On a subscription it covers each event's value, never the source.
import {
  assertValidSchema,
  buildSchema,
  coerceInputLiteral,
  getNamedType,
  GraphQLError,
  GraphQLScalarType,
  isAbstractType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isScalarType,
  isSpecifiedScalarType,
  Kind,
  resolveSchemaCoordinate,
  valueFromASTUntyped,
} from "graphql";
import type {
  GraphQLArgument,
  GraphQLField,
  GraphQLFieldResolver,
  GraphQLInputField,
  GraphQLScalarLiteralParser,
  GraphQLSchema,
  ResolvedSchemaElement,
  ValueNode,
} from "graphql";

import { GqlError } from "./errors.ts";
import type { GqlScalar, GratosResolver, GratosSchema } from "./gratosSchema.ts";
import { fieldInfo } from "./info.ts";
import type { Frame } from "./info.ts";
import { isPromiseLike } from "./promise.ts";

const SEMANTIC_NON_NULL = "semanticNonNull";
const NON_NULL_MESSAGE = "Cannot return null for semantically non-nullable field.";

type Resolver = GraphQLFieldResolver<unknown, Frame>;
type Field = GraphQLField<unknown, Frame>;

/** The app's resolver as the engine calls it: it receives its own context, and Gratos' info. */
const resolverOf =
  (resolve: GratosResolver): Resolver =>
  (source, args, frame, info) =>
    resolve(source, args, frame.context, fieldInfo(info, frame.execution));

/**
 * A field without a resolver: its source's property of that name, called when it is a function.
 * The engine's own default would pass that function the Frame.
 */
export const readProperty: Resolver = (source, args, frame, info) => {
  if ((typeof source !== "object" || source === null) && typeof source !== "function") {
    return undefined;
  }
  // oxlint-disable-next-line quality/no-reflect-get -- a source is any object of the app's.
  const property: unknown = Reflect.get(source, info.fieldName);
  if (typeof property !== "function") {
    return property;
  }
  // oxlint-disable-next-line quality/no-reflect-apply -- its `this` is the source.
  return Reflect.apply(property, source, [args, frame.context, fieldInfo(info, frame.execution)]);
};

const assertNonNull = <T>(value: T): T => {
  if (value === null || value === undefined) {
    throw new Error(NON_NULL_MESSAGE);
  }
  return value;
};

const nonNull =
  (resolve: Resolver): Resolver =>
  (source, args, context, info) => {
    const value = resolve(source, args, context, info);
    return isPromiseLike(value) ? value.then(assertNonNull) : assertNonNull(value);
  };

/** Whether the field itself (level 0, the default) is marked, and not only a list's items. */
const isSemanticNonNull = (field: Field): boolean => {
  const marker = field.astNode?.directives?.find(({ name }) => name.value === SEMANTIC_NON_NULL);
  const levels = marker?.arguments?.find(({ name }) => name.value === "levels")?.value;
  return (
    marker !== undefined &&
    (levels === undefined || [valueFromASTUntyped(levels)].flat().includes(0))
  );
};

// oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each operation has its own.
type Variables = Readonly<Record<string, unknown>> | null | undefined;

/**
 * A literal as the value a client would have sent in a variable. A variable in it that has no value
 * is left out of an object, and null in a list.
 */
// oxlint-disable-next-line quality/no-unknown-returns -- the scalar's parseValue checks it.
const plainValue = (node: ValueNode, variables: Variables): unknown => {
  switch (node.kind) {
    case Kind.INT: {
      const value = Number(node.value);
      return Number.isSafeInteger(value) ? value : BigInt(node.value);
    }
    case Kind.FLOAT:
      return Number(node.value);
    case Kind.STRING:
    case Kind.BOOLEAN:
    case Kind.ENUM:
      return node.value;
    case Kind.NULL:
      return null;
    case Kind.VARIABLE:
      return variables?.[node.name.value];
    case Kind.LIST:
      return node.values.map((item) => plainValue(item, variables) ?? null);
    case Kind.OBJECT:
      return Object.fromEntries(
        node.fields
          .map(({ name, value }) => [name.value, plainValue(value, variables)] as const)
          .filter(([, value]) => value !== undefined),
      );
  }
};

const holdsVariable = (node: ValueNode): boolean => {
  switch (node.kind) {
    case Kind.VARIABLE:
      return true;
    case Kind.LIST:
      return node.values.some(holdsVariable);
    case Kind.OBJECT:
      return node.fields.some(({ value }) => holdsVariable(value));
    default:
      return false;
  }
};

/**
 * A scalar's `parseLiteral`. The engine calls it without variables to validate a document, when a
 * literal that holds one cannot be parsed yet: it is accepted then, and parsed when it is used. The
 * engine calls it that way again, at once, for the reason a literal it has just used was refused.
 */
const literalParser = (
  parse: NonNullable<GqlScalar<unknown>["parseValue"]>,
): GraphQLScalarLiteralParser<unknown> => {
  /** What was thrown for a literal, or nothing when its value was `undefined`. */
  const refused = new WeakMap<ValueNode, { readonly thrown?: unknown }>();
  return (node, variables) => {
    if (!holdsVariable(node)) {
      return parse(plainValue(node, variables));
    }
    if (variables === undefined || variables === null) {
      const refusal = refused.get(node);
      refused.delete(node);
      if (refusal !== undefined && "thrown" in refusal) {
        throw refusal.thrown;
      }
      return refusal === undefined ? null : undefined;
    }
    try {
      const parsed = parse(plainValue(node, variables));
      if (parsed === undefined) {
        refused.set(node, {});
      }
      return parsed;
    } catch (error) {
      refused.set(node, { thrown: error });
      throw error;
    }
  };
};

/**
 * A scalar's `parseValue` as the engine calls it. A GqlError becomes the engine's own error, which
 * it reports as it is: any other error's report quotes the value, which may be a secret.
 */
const refusing =
  (parse: NonNullable<GqlScalar<unknown>["parseValue"]>): typeof parse =>
  (value) => {
    try {
      return parse(value);
    } catch (error) {
      throw error instanceof GqlError
        ? new GraphQLError(error.message, { originalError: error, extensions: error.extensions })
        : error;
    }
  };

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * What a field of a scalar without a `serialize` sends: the value itself, with each bigint in it,
 * which JSON has no form for, as a number with all its digits. An object that says how it is sent
 * (`toJSON`) is left alone. It is not the scalar's `serialize`, which also prints its defaults.
 */
// oxlint-disable-next-line quality/no-unknown-returns -- the app's own value.
const sendable = (value: unknown): unknown => {
  if (typeof value === "bigint") {
    return JSON.rawJSON(String(value));
  }
  if (typeof value !== "object" || value === null || "toJSON" in value || JSON.isRawJSON(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sendable);
  }
  if (isPromiseLike(value)) {
    return value.then(sendable);
  }
  return isPlainObject(value)
    ? Object.fromEntries(Object.entries(value).map(([key, member]) => [key, sendable(member)]))
    : value;
};

const sending =
  (resolve: Resolver): Resolver =>
  (source, args, context, info) =>
    sendable(resolve(source, args, context, info));

/** Gives a scalar built from SDL the app's functions. Without one, its values pass through. */
const setScalar = (scalar: GraphQLScalarType, functions: GqlScalar<unknown>): void => {
  if ("parseLiteral" in functions && functions.parseLiteral !== undefined) {
    throw new TypeError(
      `gratos-server: the scalar ${scalar.name} has a parseLiteral, which no longer exists. Its parseValue receives literals too, as plain values.`,
    );
  }
  const { serialize } = functions;
  const parseValue = refusing(functions.parseValue ?? ((value) => value));
  const configured = new GraphQLScalarType({
    name: scalar.name,
    ...(serialize === undefined ? null : { serialize }),
    parseValue,
    parseLiteral: literalParser(parseValue),
  });
  scalar.serialize = configured.serialize;
  scalar.parseValue = configured.parseValue;
  scalar.parseLiteral = configured.parseLiteral;
  scalar.coerceOutputValue = configured.coerceOutputValue;
  scalar.coerceInputValue = configured.coerceInputValue;
};

/**
 * Makes a default the value a resolver receives, before the scalars have the app's functions: the
 * SDL prints the default the resolver's own code declares, which no `parseValue` has to convert.
 */
const settleDefault = (input: GraphQLArgument | GraphQLInputField): void => {
  if (input.default?.literal !== undefined) {
    // Cloned, for ordinary objects: graphql-js makes them without a prototype.
    input.defaultValue = structuredClone(coerceInputLiteral(input.default.literal, input.type));
    input.default = undefined;
  }
};

/**
 * What Gratos 0.9 kept the annotations in, on each graphql-js object. Code that still reads them
 * there would find none, and a permission check would let everyone in: it gets an error instead.
 */
const MOVED_DIRECTIVES = {
  gratos: {
    get directives(): never {
      throw new Error(
        "gratos-server: directive annotations are no longer in graphql-js extensions. Read them from the `directives` of the GratosSchema that getSchema() returns.",
      );
    },
  },
};

const elementOf = (resolved: ResolvedSchemaElement) => {
  switch (resolved.kind) {
    case "NamedType":
      return resolved.type;
    case "Field":
      return resolved.field;
    case "InputField":
      return resolved.inputField;
    case "EnumValue":
      return resolved.enumValue;
    case "FieldArgument":
      return resolved.fieldArgument;
    case "Directive":
      return resolved.directive;
    case "DirectiveArgument":
      return resolved.directiveArgument;
  }
};

const unknownKey = (part: string, key: string, kind: string): TypeError =>
  new TypeError(
    `gratos-server: the schema's ${part} has "${key}", which is not ${kind} in its typeDefs.`,
  );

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

/** The engine's schema for `schema`. Throws when it is not valid. */
export const buildEngineSchema = (schema: GratosSchema): GraphQLSchema => {
  assertGratosSchema(schema);
  const built = buildSchema(schema.typeDefs, { noLocation: true });
  assertValidSchema(built);

  const pending = new Set(Object.keys(schema.fields));
  const types = Object.values(built.getTypeMap());
  // First, since the defaults below are made with them.
  types
    .filter((type) => isScalarType(type))
    .filter((type) => !isSpecifiedScalarType(type))
    .forEach((type) => setScalar(type, {}));
  for (const type of types) {
    if (isInputObjectType(type)) {
      Object.values(type.getFields()).forEach(settleDefault);
    }
    if (!(isObjectType(type) || isInterfaceType(type)) || type.name.startsWith("__")) {
      continue;
    }
    for (const field of Object.values(type.getFields())) {
      const coordinate = `${type.name}.${field.name}`;
      pending.delete(coordinate);
      field.args.forEach(settleDefault);
      if (isInterfaceType(type)) {
        // Never run: a value's own type has the field that is.
        continue;
      }
      const { resolve, subscribe } = schema.fields[coordinate] ?? {};
      const own = resolve === undefined ? readProperty : resolverOf(resolve);
      const named = getNamedType(field.type);
      const passes =
        isScalarType(named) &&
        !isSpecifiedScalarType(named) &&
        schema.scalars?.[named.name]?.serialize === undefined;
      const sent = passes ? sending(own) : own;
      if (isSemanticNonNull(field)) {
        field.resolve = nonNull(sent);
      } else if (sent !== readProperty) {
        field.resolve = sent;
      }
      if (subscribe !== undefined) {
        field.subscribe = resolverOf(subscribe);
      }
    }
  }
  for (const coordinate of pending) {
    throw unknownKey("fields", coordinate, "an object type's or an interface's field");
  }
  for (const [name, resolveType] of Object.entries(schema.resolveType ?? {})) {
    const type = built.getType(name);
    if (!isAbstractType(type)) {
      throw unknownKey("resolveType", name, "an interface or a union");
    }
    type.resolveType = (value) => resolveType(value);
  }
  for (const [name, functions] of Object.entries(schema.scalars ?? {})) {
    const type = built.getType(name);
    if (!isScalarType(type) || isSpecifiedScalarType(type)) {
      throw unknownKey("scalars", name, "a custom scalar");
    }
    setScalar(type, functions);
  }
  for (const coordinate of Object.keys(schema.directives ?? {})) {
    const resolved = resolveSchemaCoordinate(built, coordinate);
    if (resolved === undefined) {
      throw unknownKey("directives", coordinate, "an element");
    }
    elementOf(resolved).extensions = MOVED_DIRECTIVES;
  }
  return built;
};
