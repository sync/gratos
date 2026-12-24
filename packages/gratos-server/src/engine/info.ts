// What app code sees of an execution. The engine runs with a Frame as its context: the app's own
// context beside the identity of the execution. App code only ever receives the first; each GqlInfo
// holds the second privately, so the Effect layer finds its scope from `info`, wherever and
// whenever a resolver runs.
import { getSelection } from "@dblechoc/gqqql/execution";
import type { ResolverField } from "@dblechoc/gqqql/execution";

import type { GqlInfo, GqlSelection } from "./gratosSchema.ts";

/**
 * One execution of an operation, by identity: a new object for each, made by the core before the
 * context. It is never looked up by Request, since one object can serve two executions.
 */
export interface Execution {
  readonly operationType: GqlInfo["operationType"];
}

/** The engine's context. */
export interface Frame {
  readonly context: unknown;
  readonly execution: Execution;
}

const EXECUTION: unique symbol = Symbol("gratos.execution");
const FIELD: unique symbol = Symbol("gratos.engineField");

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
  readonly [FIELD]: ResolverField;

  constructor(field: ResolverField, execution: Execution) {
    this.fieldName = field.name;
    this.parentType = field.parentType.name;
    this.operationType = execution.operationType;
    this.variables = field.variables;
    this[EXECUTION] = execution;
    this[FIELD] = field;
  }

  get path(): ReadonlyArray<string | number> {
    return this[FIELD].path();
  }

  get signal(): AbortSignal {
    return this[FIELD].signal;
  }

  get selection(): GqlSelection {
    return getSelection(this[FIELD]);
  }
}

export const fieldInfo = (field: ResolverField, execution: Execution): GqlInfo =>
  new FieldInfo(field, execution);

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
  isFieldInfo(info) ? info[FIELD].signal : info.signal;
