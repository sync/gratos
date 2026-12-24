// What app code sees of an execution. The engine runs with a Frame as its context value: the app's
// own context beside the identity of the execution. App code only ever receives the first; each
// GqlInfo holds the second privately, so the Effect layer finds its scope from `info`, wherever and
// whenever a resolver runs.
import { getDirectiveValues, GraphQLIncludeDirective, GraphQLSkipDirective, Kind } from "graphql";
import type { FieldNode, GraphQLResolveInfo, SelectionNode, SelectionSetNode } from "graphql";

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

/** The schema names a selection holds, each with the field nodes that select it. */
type Selected = ReadonlyMap<string, ReadonlyArray<FieldNode>>;

const NONE: ReadonlyArray<FieldNode> = [];

class Selection implements GqlSelection {
  readonly #info: GraphQLResolveInfo;
  readonly #nodes: ReadonlyArray<FieldNode>;
  #fields: Selected | undefined;

  constructor(info: GraphQLResolveInfo, nodes: ReadonlyArray<FieldNode>) {
    this.#info = info;
    this.#nodes = nodes;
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

  #selected(): Selected {
    if (this.#fields !== undefined) {
      return this.#fields;
    }
    const fields = new Map<string, Array<FieldNode>>();
    const spread = new Set<string>();
    const collect = (set: SelectionSetNode | undefined): void => {
      for (const node of set?.selections ?? []) {
        if (!this.#includes(node)) {
          continue;
        }
        if (node.kind === Kind.FIELD) {
          const same = fields.get(node.name.value);
          if (same === undefined) {
            fields.set(node.name.value, [node]);
          } else {
            same.push(node);
          }
        } else if (node.kind === Kind.INLINE_FRAGMENT) {
          collect(node.selectionSet);
        } else if (!spread.has(node.name.value)) {
          spread.add(node.name.value);
          collect(this.#info.fragments[node.name.value]?.selectionSet);
        }
      }
    };
    for (const node of this.#nodes) {
      collect(node.selectionSet);
    }
    this.#fields = fields;
    return fields;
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
    return new Selection(this[ENGINE], this[ENGINE].fieldNodes);
  }
}

export const fieldInfo = (info: GraphQLResolveInfo, execution: Execution): GqlInfo =>
  new FieldInfo(info, execution);

/** Whether the engine made `info`, or it is a copy of one that is (without its getters). */
const isFieldInfo = (info: GqlInfo): info is FieldInfo => EXECUTION in info;

/**
 * The execution a resolver runs in, from its info or a copy of it. `undefined` for an info the
 * engine did not make (a unit test's).
 */
export const executionOf = (info: GqlInfo): Execution | undefined =>
  isFieldInfo(info) ? info[EXECUTION] : undefined;

/** `info.signal`, which a copy of an info has lost. */
export const signalOfInfo = (info: GqlInfo): AbortSignal | undefined =>
  isFieldInfo(info) ? info[ENGINE].getAbortSignal() : info.signal;
