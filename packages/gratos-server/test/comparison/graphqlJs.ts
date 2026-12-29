// A GratosSchema on graphql-js, as Gratos 0.10 ran it: what test/comparison compares the engine
// with. graphql is a private devDependency, only for this and for the compiler's own output.
import {
  assertValidSchema,
  buildSchema,
  coerceInputLiteral,
  execute,
  experimentalExecuteIncrementally,
  getOperationAST,
  GraphQLError,
  GraphQLScalarType,
  isAbstractType,
  isInputObjectType,
  isObjectType,
  isScalarType,
  isSpecifiedScalarType,
  Kind,
  parse,
  specifiedRules,
  validate,
  valueFromASTUntyped,
} from "graphql";
import type {
  ExecutionArgs,
  GraphQLArgument,
  GraphQLField,
  GraphQLFieldResolver,
  GraphQLInputField,
  GraphQLSchema,
  ValueNode,
} from "graphql";

import { isGqlError } from "../../src/engine/errors.ts";
import { isPromiseLike } from "../../src/engine/promise.ts";
import type { GqlInfo, GqlScalar, GratosSchema } from "../../src/index.ts";

type Resolver = GraphQLFieldResolver<unknown, unknown>;

const assertNonNull = <T>(value: T): T => {
  if (value === null || value === undefined) {
    throw new Error("Cannot return null for semantically non-nullable field.");
  }
  return value;
};

/** `@semanticNonNull`, on the field itself. */
const isSemanticNonNull = (field: GraphQLField<unknown, unknown>): boolean => {
  const marker = field.astNode?.directives?.find(({ name }) => name.value === "semanticNonNull");
  const levels = marker?.arguments?.find(({ name }) => name.value === "levels")?.value;
  return (
    marker !== undefined &&
    (levels === undefined || [valueFromASTUntyped(levels)].flat().includes(0))
  );
};

export type Variables = Readonly<Record<string, unknown>>;

// The comparison's resolvers read no info.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above.
const NO_INFO = {} as GqlInfo;

/** A literal as the value a client would have sent in a variable. */
const plainValue = (
  node: ValueNode,
  variables: Variables | null | undefined,
  integer: (digits: string) => number | bigint,
): unknown => {
  switch (node.kind) {
    case Kind.INT:
      return integer(node.value);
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
      return node.values.map((item) => plainValue(item, variables, integer) ?? null);
    case Kind.OBJECT:
      return Object.fromEntries(
        node.fields
          .map(({ name, value }) => [name.value, plainValue(value, variables, integer)] as const)
          .filter(([, value]) => value !== undefined),
      );
  }
};

const exactInteger = (digits: string): number | bigint => {
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : BigInt(digits);
};

const holdsVariable = (node: ValueNode): boolean =>
  node.kind === Kind.VARIABLE ||
  (node.kind === Kind.LIST && node.values.some(holdsVariable)) ||
  (node.kind === Kind.OBJECT && node.fields.some(({ value }) => holdsVariable(value)));

const setScalar = (scalar: GraphQLScalarType, functions: GqlScalar<unknown>): void => {
  const { serialize, parseValue } = functions;
  const parsed = (value: unknown): unknown => {
    try {
      return parseValue === undefined ? value : parseValue(value);
    } catch (error) {
      throw isGqlError(error)
        ? new GraphQLError(error.message, { originalError: error, extensions: error.extensions })
        : error;
    }
  };
  const configured = new GraphQLScalarType({
    name: scalar.name,
    ...(serialize === undefined ? null : { serialize }),
    parseValue: parsed,
    // Validation calls it without variables: a literal that holds one is parsed when it is used.
    parseLiteral: (node, variables) =>
      holdsVariable(node) && (variables === undefined || variables === null)
        ? null
        : parsed(plainValue(node, variables, parseValue === undefined ? Number : exactInteger)),
  });
  scalar.serialize = configured.serialize;
  scalar.parseValue = configured.parseValue;
  scalar.parseLiteral = configured.parseLiteral;
  scalar.coerceOutputValue = configured.coerceOutputValue;
  scalar.coerceInputValue = configured.coerceInputValue;
};

/** A default is what the SDL has: no `parseValue` converts it. */
const settleDefault = (input: GraphQLArgument | GraphQLInputField): void => {
  if (input.default?.literal !== undefined) {
    input.defaultValue = coerceInputLiteral(input.default.literal, input.type);
    input.default = undefined;
  }
};

/** The schema graphql-js runs for `schema`. */
export const graphqlJsSchema = (schema: GratosSchema): GraphQLSchema => {
  const built = buildSchema(schema.typeDefs, { noLocation: true });
  assertValidSchema(built);
  const types = Object.values(built.getTypeMap());
  const scalars = types.filter(
    (type): type is GraphQLScalarType => isScalarType(type) && !isSpecifiedScalarType(type),
  );
  for (const scalar of scalars) {
    setScalar(scalar, {});
  }
  for (const type of types) {
    if (isInputObjectType(type)) {
      Object.values(type.getFields()).forEach(settleDefault);
    } else if (isObjectType(type) && !type.name.startsWith("__")) {
      for (const field of Object.values(type.getFields())) {
        field.args.forEach(settleDefault);
        const resolve = schema.fields[`${type.name}.${field.name}`]?.resolve;
        if (resolve !== undefined) {
          const marked = isSemanticNonNull(field);
          const resolver: Resolver = (source, args, context) => {
            const value = resolve(source, args, context, NO_INFO);
            if (!marked) {
              return value;
            }
            return isPromiseLike(value) ? value.then(assertNonNull) : assertNonNull(value);
          };
          field.resolve = resolver;
        }
      }
    } else if (isAbstractType(type)) {
      const resolveType = schema.resolveType?.[type.name];
      if (resolveType !== undefined) {
        type.resolveType = (value) => resolveType(value);
      }
    }
  }
  for (const scalar of scalars) {
    setScalar(scalar, schema.scalars?.[scalar.name] ?? {});
  }
  return built;
};

export interface Request {
  readonly query: string;
  readonly variables?: Variables;
}

/** The execution's arguments, or the errors of a request graphql-js refuses before executing. */
export const prepare = (
  schema: GraphQLSchema,
  { query, variables }: Request,
): ExecutionArgs | { readonly errors: ReadonlyArray<GraphQLError> } => {
  let document;
  try {
    document = parse(query);
  } catch (error) {
    if (error instanceof GraphQLError) {
      return { errors: [error] };
    }
    throw error;
  }
  // graphql-js 17.2 refuses a document that reuses its fragments a lot. The server's own limit for
  // that is `maxQueryLength`, outside the engine, and the hostile suite turns it off too.
  const errors = validate(schema, document, specifiedRules, { maxFragmentReuseWork: Infinity });
  if (errors.length > 0) {
    return { errors };
  }
  return {
    schema,
    document,
    operationName: getOperationAST(document)?.name?.value,
    variableValues: variables,
  };
};

export const runGraphqlJs = async (schema: GraphQLSchema, request: Request) => {
  const args = prepare(schema, request);
  return "errors" in args ? args : execute(args);
};

export const runGraphqlJsIncrementally = async (schema: GraphQLSchema, request: Request) => {
  const args = prepare(schema, request);
  return "errors" in args ? args : experimentalExecuteIncrementally(args);
};
