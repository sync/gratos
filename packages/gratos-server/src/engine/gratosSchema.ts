// The schema `createServer` takes: what Gratos' generated `getSchema()` returns. `gratos` exports
// the same types; they are declared here again so the server needs no compiler installed
// (test/types.test.ts checks that the two are the same).
import type {
  GraphQLResolveInfo,
  GraphQLScalarLiteralParser,
  GraphQLScalarSerializer,
  GraphQLScalarValueParser,
} from "graphql";

/** What a resolver receives about the field it resolves. */
export type GqlInfo = GraphQLResolveInfo;

/** A custom scalar's functions. Without `serialize` or `parseValue`, the value passes through. */
export type GqlScalar<TInternal> = {
  /** Converts a resolver's value to what the client receives. */
  serialize?: GraphQLScalarSerializer<unknown>;
  /** Converts a variable's value, which is untrusted, to what a resolver receives. */
  parseValue?: GraphQLScalarValueParser<TInternal>;
  /** Converts a literal in a document to what a resolver receives. Without it, `parseValue` does. */
  parseLiteral?: GraphQLScalarLiteralParser<TInternal>;
};

/** A field's resolver (or, in `subscribe`, its source). */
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
 * A schema as plain data. To change one, copy it:
 * `{ ...schema, fields: { ...schema.fields, "Query.order": { resolve } } }`.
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
