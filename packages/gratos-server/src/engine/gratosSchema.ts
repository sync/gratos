// The schema `createServer` takes: what Gratos' generated `getSchema()` returns, and what a
// resolver receives. `gratos` exports the same types; they are declared here again so the server
// needs no compiler installed (test/engine.test.ts checks that the two are the same).

/**
 * The fields the client asked for below a field, by schema name: across aliases and fragments,
 * without the ones `@skip` or `@include` leaves out.
 */
export type GqlSelection = {
  /** The names of the fields selected here. Empty for a scalar or an enum. */
  readonly names: () => ReadonlyArray<string>;
  /** Whether a field is selected: `has("customer", "name")` for the name of the customer. */
  readonly has: (...path: ReadonlyArray<string>) => boolean;
  /** What is selected below a field: empty when the field itself is not selected. */
  readonly at: (...path: ReadonlyArray<string>) => GqlSelection;
};

/**
 * What a resolver receives about the field it resolves.
 *
 * `path`, `signal` and `selection` are read when they are asked for, so a copy (`{ ...info }`) does
 * not have them: pass `info` itself on.
 */
export type GqlInfo = {
  /** The field's name in the schema, whatever its alias. */
  readonly fieldName: string;
  /** The name of the type the field is on. */
  readonly parentType: string;
  readonly operationType: "query" | "mutation" | "subscription";
  /** The operation's variables, with their defaults, as resolvers receive them. */
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each operation has its own variables.
  readonly variables: Readonly<Record<string, unknown>>;
  /** Where the field is in the result, from the root: `["orders", 0, "total"]`. */
  readonly path: ReadonlyArray<string | number>;
  /** Aborts once the field's value is no longer needed: the client left, say. */
  readonly signal: AbortSignal;
  readonly selection: GqlSelection;
};

/** A custom scalar's functions. Without `serialize` or `parseValue`, the value passes through. */
export type GqlScalar<TInternal> = {
  /** Converts a resolver's value to what the client receives. */
  // oxlint-disable-next-line quality/no-unknown-returns -- a resolver returns any value of its scalar.
  serialize?: (value: unknown) => unknown;
  /**
   * Converts what the client sent, which is untrusted, to what a resolver receives. A variable and
   * a literal in the document arrive alike, as plain values. In a literal, an integer outside the
   * safe range arrives as a bigint, and an enum value as a string.
   */
  parseValue?: (value: unknown) => TInternal;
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
