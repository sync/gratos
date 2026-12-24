// Operations and resolvers made from a seed, for any SDL (test/comparison/comparison.test.ts).
// Everything random comes from the seed, so a failure is run again by its seed.
import {
  getNamedType,
  getNullableType,
  isAbstractType,
  isCompositeType,
  isEnumType,
  isInputObjectType,
  isLeafType,
  isListType,
  isNonNullType,
  isObjectType,
} from "graphql";
import type {
  GraphQLCompositeType,
  GraphQLField,
  GraphQLInputType,
  GraphQLOutputType,
  GraphQLSchema,
} from "graphql";

import { isPromiseLike } from "../../src/engine/promise.ts";
import { GqlError } from "../../src/index.ts";
import type { GratosResolver, GratosSchema } from "../../src/index.ts";
import type { Request } from "./graphqlJs.ts";

/** A generator of numbers from a seed (mulberry32). */
export const random = (seed: number) => {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    below: (limit: number): number => Math.floor(next() * limit),
    chance: (probability: number): boolean => next() < probability,
    pick: <T>(values: ReadonlyArray<T>): T => {
      const picked = values[Math.floor(next() * values.length)];
      if (picked === undefined) {
        throw new Error("nothing to pick from");
      }
      return picked;
    },
  };
};
type Random = ReturnType<typeof random>;

/** A number from a string, to give each field of a seed a behaviour of its own. */
const hash = (text: string): number => {
  let value = 2_166_136_261;
  for (const character of text) {
    value = Math.imul(value ^ (character.codePointAt(0) ?? 0), 16_777_619);
  }
  return value >>> 0;
};

const LEAVES: Readonly<Record<string, ReadonlyArray<unknown>>> = {
  Int: [0, 1, -7, 2_147_483_647],
  Float: [0, 1.5, -2e10, 3],
  String: ["", "text", 'a "quoted" \n line', "é\u2028"],
  Boolean: [true, false],
  ID: ["", "id-1", "7"],
};

/** An object a mocked resolver gives: `key` is where it is in the result, whatever the aliases. */
interface MockObject {
  readonly __typename: string;
  readonly key: string;
}

const valueOf = (
  type: GraphQLOutputType,
  schema: GraphQLSchema,
  use: Random,
  key: string,
): unknown => {
  const nullable = getNullableType(type);
  // A null where the schema has none is an error that nulls the parent.
  if (use.chance(isNonNullType(type) ? 0.03 : 0.12)) {
    return use.chance(0.5) ? null : undefined;
  }
  if (isListType(nullable)) {
    const items = Array.from({ length: use.below(4) }, (_, index) => {
      if (use.chance(0.04)) {
        return use.chance(0.5)
          ? new GqlError("a returned item error", { extensions: { code: "ITEM" } })
          : Promise.reject(new GqlError("a rejected item", { extensions: { code: "REJECTED" } }));
      }
      const item = valueOf(nullable.ofType, schema, use, `${key}.${index}`);
      return use.chance(0.2) ? Promise.resolve(item) : item;
    });
    // A rejected item the engine never reads must not fail the process.
    for (const item of items) {
      if (isPromiseLike(item)) {
        item.then(undefined, () => undefined);
      }
    }
    return use.chance(0.15) ? new Set(items) : items;
  }
  if (isLeafType(nullable)) {
    return isEnumType(nullable)
      ? use.pick(nullable.getValues()).name
      : use.pick(LEAVES[nullable.name] ?? ["custom", 5, "refuse me"]);
  }
  const concrete = isAbstractType(nullable)
    ? use.pick(schema.getPossibleTypes(nullable)).name
    : nullable.name;
  const object: MockObject = { __typename: concrete, key };
  return object;
};

/**
 * Resolvers for every field of `schema`, whose behaviour the seed gives: a value, a promise of one,
 * a null, or an error thrown, rejected or returned. `calls` records each call with its arguments,
 * and `hold` may keep one waiting.
 */
export const mockSchema = (
  typeDefs: string,
  schema: GraphQLSchema,
  seed: number,
  extra: Partial<GratosSchema> = {},
  hold: (call: string) => Promise<void> | undefined = () => undefined,
): { readonly schema: GratosSchema; readonly calls: Array<string> } => {
  const calls: Array<string> = [];
  const resolverOf = (coordinate: string, type: GraphQLOutputType): GratosResolver => {
    const kind = random(hash(`${seed} ${coordinate}`)).below(30);
    return (source: MockObject | undefined, args) => {
      const given = JSON.stringify(args, (_name, value: unknown) =>
        typeof value === "bigint" ? `${value}n` : value,
      );
      // By object and arguments, not by call: the two engines may call resolvers in another order.
      const key = `${source?.key ?? ""}/${coordinate} ${given}`;
      calls.push(key);
      const use = random(hash(`${seed} ${key}`));
      const held = hold(key);
      const error = new GqlError("deliberate", { extensions: { code: coordinate } });
      switch (kind) {
        case 0:
          throw error;
        case 1:
          return Promise.reject(error);
        case 2:
          return error;
        case 3:
          return Promise.resolve(error);
        default:
          return held === undefined
            ? kind % 2 === 0
              ? Promise.resolve(valueOf(type, schema, use, key))
              : valueOf(type, schema, use, key)
            : held.then(() => valueOf(type, schema, use, key));
      }
    };
  };
  const fields = Object.values(schema.getTypeMap())
    .filter((type) => isObjectType(type))
    .filter(({ name }) => !name.startsWith("__") && name !== "Subscription")
    .flatMap((type) =>
      Object.values(type.getFields()).map((field) => {
        const coordinate = `${type.name}.${field.name}`;
        return [coordinate, { resolve: resolverOf(coordinate, field.type) }] as const;
      }),
    );
  return { schema: { ...extra, typeDefs, fields: Object.fromEntries(fields) }, calls };
};

/** JSON as a GraphQL literal. */
const literalOf = (value: unknown, type: GraphQLInputType): string => {
  const nullable = getNullableType(type);
  if (value === null || value === undefined) {
    return "null";
  }
  if (Array.isArray(value)) {
    const item = isListType(nullable) ? nullable.ofType : type;
    return `[${value.map((each) => literalOf(each, item)).join(", ")}]`;
  }
  if (typeof value === "object") {
    const inputs = isInputObjectType(nullable) ? nullable.getFields() : {};
    return `{ ${Object.entries(value)
      .map(([name, each]) => `${name}: ${literalOf(each, inputs[name]?.type ?? type)}`)
      .join(", ")} }`;
  }
  return isEnumType(getNamedType(type)) && typeof value === "string"
    ? value
    : JSON.stringify(value);
};

const WRONG = ["wrong", 1.5, 3e10, true, null, [], ["wrong"], {}, { nope: 1 }];

/** An input value for `type`, sometimes a wrong one. */
const inputOf = (type: GraphQLInputType, use: Random, wrong: number, depth = 0): unknown => {
  if (use.chance(wrong)) {
    return use.pick(WRONG);
  }
  const nullable = getNullableType(type);
  if (!isNonNullType(type) && use.chance(0.15)) {
    return null;
  }
  if (isListType(nullable)) {
    // A single value is a list of one.
    return use.chance(0.2)
      ? inputOf(nullable.ofType, use, wrong, depth)
      : Array.from({ length: use.below(3) }, () => inputOf(nullable.ofType, use, wrong, depth));
  }
  if (isInputObjectType(nullable)) {
    const fields = Object.values(nullable.getFields());
    const chosen =
      nullable.isOneOf && !use.chance(wrong)
        ? [use.pick(fields)]
        : fields.filter(
            (field) =>
              (isNonNullType(field.type) && field.default === undefined) ||
              (depth < 3 && use.chance(0.5)),
          );
    return Object.fromEntries(
      chosen.map((field) => [
        field.name,
        inputOf(field.type, use, wrong, depth + 1) ??
          (nullable.isOneOf && !use.chance(wrong) ? "set" : null),
      ]),
    );
  }
  if (isEnumType(nullable)) {
    return use.pick(nullable.getValues()).name;
  }
  return use.pick(LEAVES[nullable.name] ?? ["custom", 5, 2 ** 53 + 2, "refuse me"]);
};

/** A request of `schema`, usually a valid one, with @defer and @stream when `incremental`. */
export const generateRequest = (
  schema: GraphQLSchema,
  seed: number,
  incremental = false,
): Request => {
  const use = random(seed);
  let labels = 0;
  let streams = 0;
  // Most documents have no mistake: one makes graphql-js refuse the whole document.
  const mistakes = !incremental && use.chance(0.25) ? 0.04 : 0;
  const wrong = !incremental && use.chance(0.3) ? 0.08 : 0;
  const declared: Array<string> = [];
  const variables: Record<string, unknown> = {};
  const fragments: Array<string> = [];
  let budget = 30;

  const variable = (type: GraphQLInputType): string => {
    const name = `v${declared.length}`;
    const hasDefault = !isNonNullType(type) && use.chance(0.3);
    // A looser type is allowed only where the position has a default: a mistake, sometimes.
    const written = isNonNullType(type) && use.chance(0.1) ? type.ofType : type;
    declared.push(
      `$${name}: ${String(written)}${hasDefault ? ` = ${literalOf(inputOf(type, use, 0) ?? null, type)}` : ""}`,
    );
    if (isNonNullType(type) ? !use.chance(wrong) : use.chance(0.7)) {
      variables[name] = inputOf(type, use, wrong);
    }
    return `$${name}`;
  };

  const argumentsOf = (field: GraphQLField<unknown, unknown>): string => {
    const given = field.args
      .filter(
        (arg) =>
          (isNonNullType(arg.type) && arg.default === undefined && !use.chance(mistakes)) ||
          use.chance(0.5),
      )
      .map((arg) => {
        const value = use.chance(0.5)
          ? variable(arg.type)
          : literalOf(inputOf(arg.type, use, wrong), arg.type);
        return `${arg.name}: ${value}`;
      });
    if (use.chance(mistakes)) {
      given.push("unknownArgument: 1");
    }
    return given.length === 0 ? "" : `(${given.join(", ")})`;
  };

  const directive = (): string => {
    if (!use.chance(0.1)) {
      return "";
    }
    const name = use.pick(["skip", "include"]);
    if (use.chance(0.5)) {
      return ` @${name}(if: ${String(use.chance(0.5))})`;
    }
    const at = declared.length;
    declared.push(`$v${at}: Boolean!`);
    variables[`v${at}`] = use.chance(0.5);
    return ` @${name}(if: $v${at})`;
  };

  const defer = (): string => {
    if (!incremental || !use.chance(0.6)) {
      return directive();
    }
    labels += 1;
    return ` @defer(label: "D${labels}")`;
  };

  const stream = (type: GraphQLOutputType): string => {
    if (!incremental || !isListType(getNullableType(type)) || !use.chance(0.4)) {
      return "";
    }
    labels += 1;
    streams += 1;
    return ` @stream(initialCount: ${use.below(3)}, label: "S${labels}")`;
  };

  const selections = (type: GraphQLCompositeType, depth: number): string => {
    const fields = isObjectType(type) || "getFields" in type ? Object.values(type.getFields()) : [];
    const parts = Array.from({ length: 1 + use.below(4) }, (): string => {
      budget -= 1;
      if (fields.length === 0 || use.chance(0.08)) {
        return `${use.chance(0.3) ? "t: " : ""}__typename`;
      }
      if (use.chance(mistakes)) {
        return use.pick(["noSuchField", "...NoSuchFragment", "... on NoSuchType { __typename }"]);
      }
      if (depth > 0 && budget > 0 && use.chance(0.2)) {
        // On the type itself, one of its possible types, or, by mistake, any other.
        const on = use.chance(mistakes)
          ? use.pick(Object.values(schema.getTypeMap()).filter((each) => isCompositeType(each)))
          : isAbstractType(type)
            ? use.pick([type, ...schema.getPossibleTypes(type)])
            : type;
        const before = streams;
        const body = selections(on, depth - 1);
        // A list selected with and without @defer is not streamed (comparison.test.ts).
        const again = streams === before && use.chance(0.2);
        if (use.chance(0.5)) {
          return `... on ${on.name}${defer()} { ${body} }`;
        }
        const name = `F${fragments.length}`;
        fragments.push(`fragment ${name} on ${on.name} { ${body} }`);
        return `...${name}${defer()}${again ? ` ...${name}` : ""}`;
      }
      const field = use.pick(fields);
      const named = getNamedType(field.type);
      const nested = isCompositeType(named);
      if (nested && (depth === 0 || budget <= 0)) {
        return "__typename";
      }
      // Aliased unless it has no arguments: two uses of a name with different ones conflict.
      const alias =
        field.args.length > 0 && !use.chance(mistakes)
          ? `a${budget}: `
          : use.chance(0.15)
            ? `${use.pick(["x", "y"])}${field.name}: `
            : "";
      const written = `${alias}${field.name}${argumentsOf(field)}${directive()}${stream(field.type)}`;
      return nested && !use.chance(mistakes)
        ? `${written} { ${selections(named, depth - 1)} }`
        : written;
    });
    return parts.join(" ");
  };

  const mutation = schema.getMutationType();
  const query = schema.getQueryType();
  const root = !incremental && mutation && use.chance(0.2) ? mutation : query;
  const isMutation = root === mutation;
  if (root === undefined || root === null) {
    throw new Error("no root type");
  }
  const body = selections(root, 4);
  if (use.chance(mistakes)) {
    declared.push("$unused: Int");
  }
  const head = `${isMutation ? "mutation" : "query"} Q${declared.length === 0 ? "" : `(${declared.join(", ")})`}`;
  return { query: [`${head} { ${body} }`, ...fragments].join("\n"), variables };
};
