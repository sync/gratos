// Custom scalars: the app's `serialize` and `parseValue` as the engine calls them. A literal goes
// through `parseValue` as the value a client would have sent in a variable, and a scalar without a
// function passes its values through.
import { Kind } from "@dblechoc/gqqql/ast";
import type { ConstValue, Value } from "@dblechoc/gqqql/ast";
import type { Schema } from "@dblechoc/gqqql/schema";
import type { ScalarHooks } from "@dblechoc/gqqql/values";

import { GqlError } from "./errors.ts";
import type { GqlScalar } from "./gratosSchema.ts";

// oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each operation has its own.
type Variables = Readonly<Record<string, unknown>>;

const NO_VARIABLES: Variables = {};

/**
 * A literal as the value a client would have sent in a variable. A variable in it that has no value
 * is left out of an object, and null in a list. `integer` reads an integer's digits.
 */
const plainValue = (
  node: Value,
  variables: Variables,
  integer: (digits: string) => number | bigint,
  // oxlint-disable-next-line quality/no-unknown-returns -- the scalar's parseValue checks it.
): unknown => {
  switch (node.kind) {
    case Kind.Int:
      return integer(node.value);
    case Kind.Float:
      return Number(node.value);
    case Kind.String:
    case Kind.Boolean:
    case Kind.Enum:
      return node.value;
    case Kind.Null:
      return null;
    case Kind.Variable:
      return variables[node.name];
    case Kind.List:
      return node.items.map((item) => plainValue(item, variables, integer) ?? null);
    case Kind.Object:
      return Object.fromEntries(
        node.fields
          .map(({ name, value }) => [name, plainValue(value, variables, integer)] as const)
          .filter(([, value]) => value !== undefined),
      );
  }
};

/** An integer with all its digits: a bigint outside JavaScript's safe range. */
const exactInteger = (digits: string): number | bigint => {
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : BigInt(digits);
};

/**
 * The literals of the SDL's defaults, those inside a list or an object included. The SDL prints the
 * default the resolver's own code declares, which no `parseValue` has to convert.
 */
export const defaultLiterals = (schema: Schema): WeakSet<Value> => {
  const literals = new WeakSet<Value>();
  const add = (value: ConstValue): void => {
    literals.add(value);
    if (value.kind === Kind.List) {
      value.items.forEach(add);
    } else if (value.kind === Kind.Object) {
      value.fields.forEach((field) => {
        add(field.value);
      });
    }
  };
  const addAll = (inputs: ReadonlyArray<{ readonly defaultValue: ConstValue | null }>): void => {
    for (const { defaultValue } of inputs) {
      if (defaultValue !== null) {
        add(defaultValue);
      }
    }
  };
  for (const type of schema.types.values()) {
    if (type.kind === Kind.InputObjectType) {
      addAll(type.fields);
    } else if (type.kind === Kind.ObjectType) {
      type.fields.forEach((field) => {
        addAll(field.arguments);
      });
    }
  }
  return literals;
};

/** What the engine calls for the scalar `name`. */
export const scalarHooks = (
  name: string,
  functions: GqlScalar<unknown>,
  defaults: WeakSet<Value>,
): ScalarHooks => {
  if ("parseLiteral" in functions && functions.parseLiteral !== undefined) {
    throw new TypeError(
      `gratos-server: the scalar ${name} has a parseLiteral, which no longer exists. Its parseValue receives literals too, as plain values.`,
    );
  }
  const { serialize, parseValue } = functions;
  /** The value, or a GqlError: the client sent it, so it is told why, but never shown the value. */
  // oxlint-disable-next-line quality/no-unknown-returns -- the app's own type.
  const parse = (value: unknown): unknown => {
    if (parseValue === undefined) {
      return value;
    }
    let parsed: unknown;
    try {
      parsed = parseValue(value);
    } catch (error) {
      if (error instanceof GqlError) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new GqlError(`Expected a value of type "${name}": ${reason}`, { cause: error });
    }
    if (parsed === undefined) {
      throw new GqlError(`Expected a value of type "${name}".`);
    }
    return parsed;
  };
  // A value that passes through may be sent as it is, and JSON has no form for a bigint.
  const integer = parseValue === undefined ? Number : exactInteger;
  return {
    coerceInput: parse,
    coerceLiteral: (literal, variables) =>
      defaults.has(literal)
        ? plainValue(literal, NO_VARIABLES, Number)
        : parse(plainValue(literal, variables, integer)),
    coerceResult: (value) => (serialize === undefined ? value : serialize(value)),
  };
};
