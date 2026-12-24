// What app code sees of an execution. The engine runs with a Frame as its context value: the app's
// own context beside the identity of the execution. App code only ever receives the first; each
// GqlInfo holds the second privately, so the Effect layer finds its scope from `info`, wherever and
// whenever a resolver runs.
import {
  getDirectiveValues,
  getNamedType,
  GraphQLIncludeDirective,
  GraphQLSkipDirective,
  isAbstractType,
  isObjectType,
  Kind,
} from "graphql";
import type {
  GraphQLObjectType,
  GraphQLOutputType,
  GraphQLResolveInfo,
  GraphQLSchema,
  NamedTypeNode,
  SelectionNode,
  SelectionSetNode,
} from "graphql";

import type { GqlInfo, GqlSelection } from "./gratosSchema.ts";

/**
 * One execution of an operation, by identity: a new object for each, made by the core before the
 * context. It is never looked up by Request, since one object can serve two executions.
 */
export interface Execution {
  readonly operationType: GqlInfo["operationType"];
}

/** The engine's context value. */
export interface Frame {
  readonly context: unknown;
  readonly execution: Execution;
}

const EXECUTION: unique symbol = Symbol("gratos.execution");
const ENGINE: unique symbol = Symbol("gratos.engineInfo");

/** A selection set, and the object types its parent may be. */
interface Part {
  readonly set: SelectionSetNode | undefined;
  readonly types: ReadonlyArray<GraphQLObjectType>;
}

const NONE: ReadonlyArray<Part> = [];

/** The object types a value of one of `types` may be: none for a scalar or an enum. */
const objectTypes = (
  schema: GraphQLSchema,
  types: ReadonlyArray<GraphQLOutputType>,
): ReadonlyArray<GraphQLObjectType> => {
  // Each named type once: the types of an interface often share a field's type.
  const named = new Set(types.map((type) => getNamedType(type)));
  const found = [...named].flatMap((type) => {
    if (isObjectType(type)) {
      return [type];
    }
    return isAbstractType(type) ? schema.getPossibleTypes(type) : [];
  });
  return named.size === 1 ? found : [...new Set(found)];
};

class Selection implements GqlSelection {
  readonly #info: GraphQLResolveInfo;
  readonly #parts: ReadonlyArray<Part>;
  #fields: ReadonlyMap<string, ReadonlyArray<Part>> | undefined;

  constructor(info: GraphQLResolveInfo, parts: ReadonlyArray<Part>) {
    this.#info = info;
    this.#parts = parts;
  }

  names(): ReadonlyArray<string> {
    return [...this.#selected().keys()];
  }

  has(...path: ReadonlyArray<string>): boolean {
    const name = path.at(-1);
    return (
      name !== undefined &&
      this.at(...path.slice(0, -1))
        .#selected()
        .has(name)
    );
  }

  at(...path: ReadonlyArray<string>): Selection {
    let found: Selection = this;
    for (const name of path) {
      found = new Selection(this.#info, found.#selected().get(name) ?? NONE);
    }
    return found;
  }

  /** The fields selected here, each with the selections below it. */
  #selected(): ReadonlyMap<string, ReadonlyArray<Part>> {
    if (this.#fields !== undefined) {
      return this.#fields;
    }
    const { schema, fragments } = this.#info;
    const fields = new Map<string, Array<Part>>();
    /** The types each fragment was already read for: a second spread adds only the others. */
    const read = new Map<string, Set<GraphQLObjectType>>();
    /** The types below a field, by the types it is on: the same for each of its aliases. */
    const below = new Map<Part["types"], Map<string, Part["types"]>>();
    const typesBelow = (types: Part["types"], name: string): Part["types"] => {
      const known = below.get(types) ?? new Map<string, Part["types"]>();
      below.set(types, known);
      const found =
        known.get(name) ??
        objectTypes(
          schema,
          types.flatMap((type) => type.getFields()[name]?.type ?? []),
        );
      known.set(name, found);
      return found;
    };
    const collect = ({ set, types }: Part): void => {
      if (types.length === 0) {
        return;
      }
      for (const node of set?.selections ?? []) {
        if (!this.#includes(node)) {
          continue;
        }
        if (node.kind === Kind.FIELD) {
          const name = node.name.value;
          const parts = fields.get(name) ?? [];
          fields.set(name, parts);
          if (node.selectionSet !== undefined) {
            parts.push({ set: node.selectionSet, types: typesBelow(types, name) });
          }
        } else if (node.kind === Kind.INLINE_FRAGMENT) {
          collect({ set: node.selectionSet, types: this.#narrow(types, node.typeCondition) });
        } else {
          const name = node.name.value;
          const fragment = fragments[name];
          const seen = read.get(name) ?? new Set();
          read.set(name, seen);
          const applies = this.#narrow(types, fragment?.typeCondition);
          const rest = seen.size === 0 ? applies : applies.filter((type) => !seen.has(type));
          for (const type of rest) {
            seen.add(type);
          }
          collect({ set: fragment?.selectionSet, types: rest });
        }
      }
    };
    this.#parts.forEach(collect);
    this.#fields = fields;
    return fields;
  }

  /** The ones of `types` a fragment on `condition` applies to. */
  #narrow(
    types: ReadonlyArray<GraphQLObjectType>,
    condition: NamedTypeNode | undefined,
  ): ReadonlyArray<GraphQLObjectType> {
    if (condition === undefined) {
      return types;
    }
    const { schema } = this.#info;
    const on = schema.getType(condition.name.value);
    const applies = types.filter(
      (type) => type === on || (isAbstractType(on) && schema.isSubType(on, type)),
    );
    // The same array when it leaves none out: typesBelow() knows it.
    return applies.length === types.length ? types : applies;
  }

  #includes(node: SelectionNode): boolean {
    const { variableValues } = this.#info;
    return (
      getDirectiveValues(GraphQLSkipDirective, node, variableValues)?.["if"] !== true &&
      getDirectiveValues(GraphQLIncludeDirective, node, variableValues)?.["if"] !== false
    );
  }
}

/** Never aborted: for an engine that gives a field no signal. */
const NEVER = new AbortController().signal;

/**
 * The info of one field. A class, for its getters: one is made for every resolver call, and most
 * resolvers read none of what they compute.
 */
class FieldInfo implements GqlInfo {
  readonly fieldName: string;
  readonly parentType: string;
  readonly operationType: GqlInfo["operationType"];
  readonly variables: GqlInfo["variables"];
  readonly [EXECUTION]: Execution;
  readonly [ENGINE]: GraphQLResolveInfo;

  constructor(info: GraphQLResolveInfo, execution: Execution) {
    this.fieldName = info.fieldName;
    this.parentType = info.parentType.name;
    this.operationType = info.operation.operation;
    this.variables = info.variableValues.coerced;
    this[EXECUTION] = execution;
    this[ENGINE] = info;
  }

  get path(): ReadonlyArray<string | number> {
    const path: Array<string | number> = [];
    for (let at: GraphQLResolveInfo["path"] | undefined = this[ENGINE].path; at; at = at.prev) {
      path.push(at.key);
    }
    return path.toReversed();
  }

  get signal(): AbortSignal {
    return this[ENGINE].getAbortSignal() ?? NEVER;
  }

  get selection(): GqlSelection {
    const { fieldNodes, schema, returnType } = this[ENGINE];
    const types = objectTypes(schema, [returnType]);
    return new Selection(
      this[ENGINE],
      fieldNodes.map(({ selectionSet }) => ({ set: selectionSet, types })),
    );
  }
}

export const fieldInfo = (info: GraphQLResolveInfo, execution: Execution): GqlInfo =>
  new FieldInfo(info, execution);

/** Whether the engine made `info`, or it is a copy of one that is (without its getters). */
const isFieldInfo = (info: GqlInfo | undefined): info is FieldInfo => {
  if (info === undefined) {
    throw new TypeError(
      "gratos-server: a resolver wrapped by effectSchema was called without its info. A wrapper passes on every argument: resolve(source, args, context, info).",
    );
  }
  return EXECUTION in info;
};

/**
 * The execution a resolver runs in, from its info or a copy of it. `undefined` for an info the
 * engine did not make (a unit test's).
 */
export const executionOf = (info: GqlInfo): Execution | undefined =>
  isFieldInfo(info) ? info[EXECUTION] : undefined;

/** `info.signal`, which a copy of an info has lost. */
export const signalOfInfo = (info: GqlInfo): AbortSignal | undefined =>
  isFieldInfo(info) ? info[ENGINE].getAbortSignal() : info.signal;
