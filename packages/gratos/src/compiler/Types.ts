import type {
  GraphQLResolveInfo,
  GraphQLScalarLiteralParser,
  GraphQLScalarSerializer,
  GraphQLScalarValueParser,
} from "graphql";

/** @gqlScalar */
export type Float = number;
/** @gqlScalar */
export type Int = number;
/** @gqlScalar */
export type ID = string;

/** @gqlInfo */
export type GqlInfo = GraphQLResolveInfo;

/**
 * A GraphQL Scalar type definition with custom serialization and parsing
 * functions.
 *
 * * `TExternal` is the type as seen by the client (e.g. in query results). This
 *   should be JSON serializable.
 * * `TInternal` is the type as seen by resolvers (e.g. in arguments and input
 *   types).
 */
export type GqlScalar<TInternal> = {
  /**
   * Converts `TInternal` returned by a resolver to `TExternal`.
   *
   * _TypeScript/Gratos confirm that all resolvers return `TInternal` type.
   *
   * However, the GraphQL spec says all values should be typechecked at runtime,
   * so if you think there your TypeScript typing is not fully sound, you can
   * opt to provide this function to perform runtime validation/conversion.
   */
  serialize?: GraphQLScalarSerializer<unknown>;

  /**
   * Parse/validate the value provided by the client into the type expected by
   * your resolvers as arguments or input type fields.
   *
   * The value provided should be treated as untrusted.
   */
  parseValue?: GraphQLScalarValueParser<TInternal>;

  /**
   * Parses/validate a literal value in the query into the type expected by your
   * resolvers as arguments or input type fields.
   *
   * Note: The AST representation does not include variables, so this function
   * will only be called for literal values in the query.
   */
  parseLiteral?: GraphQLScalarLiteralParser<TInternal>;
};

/** A field's generated resolver (or, in `subscribe`, its source): it calls the app's code. */
// oxlint-disable-next-line typescript/no-explicit-any, quality/no-unknown-returns -- each field has its own source, arguments, context and value types.
export type GratosResolver = (source: any, args: any, context: any, info: GqlInfo) => unknown;

/** A field's functions. Without `resolve`, its value is its source's property of that name. */
export type GratosField = {
  /** Gives the field's value. On a subscription, its source is each event. */
  readonly resolve?: GratosResolver;
  /** Gives a subscription's events. */
  readonly subscribe?: GratosResolver;
};

/** A directive annotation: its argument values as written, without defaults. */
export type GratosDirective = {
  readonly name: string;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each directive has its own arguments.
  readonly args: Readonly<Record<string, unknown>>;
};

/**
 * What the generated `getSchema()` returns, and `gratos-server`'s `createServer` takes: a schema as
 * plain data. To change one, copy it: `{ ...schema, fields: { ...schema.fields, … } }`.
 *
 * `fields` and `directives` are keyed by schema coordinate: `Query.order`, and in `directives` also
 * `Order`, `Query.order(id:)`, `Status.OPEN` and `@assert(is:)`.
 */
export type GratosSchema = {
  /** The schema in SDL, as in `schema.graphql`. */
  readonly typeDefs: string;
  /**
   * The fields with a resolver. Any other field is a plain property of its source. An interface's
   * field never runs, so an entry for one does nothing: the types that implement it have their own.
   */
  readonly fields: Readonly<Record<string, GratosField>>;
  /** The type name of an interface's or a union's value, where values lack a `__typename`. */
  readonly resolveType?: Readonly<Record<string, (value: unknown) => string>>;
  /** The custom scalars' functions, as given to `getSchema(config)`. */
  readonly scalars?: Readonly<Record<string, GqlScalar<unknown>>>;
  /** The directive annotations of each element that has some. */
  readonly directives?: Readonly<Record<string, ReadonlyArray<GratosDirective>>>;
};
