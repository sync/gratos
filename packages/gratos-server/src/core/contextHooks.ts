// The hooks run once the context is made: a plugin's `onContext`, and the Effect layer's own.
import type { OperationDefinitionNode } from "graphql";

import type { Execution } from "../engine/info.ts";
import type { PromiseOrValue } from "../engine/promise.ts";
import type { Plugin } from "./types.ts";

/**
 * A plugin's `onContext` as the Effect layer has it: it also receives the execution, which it binds
 * its scope to. Private to this package: app plugins get `onContext`.
 */
export const ON_EXECUTION: unique symbol = Symbol("gratos.onExecution");

export interface ExecutionPlugin<Ctx> {
  readonly [ON_EXECUTION]: (
    ctx: Ctx,
    request: Request,
    operation: OperationDefinitionNode,
    execution: Execution,
  ) => PromiseOrValue<void>;
}

/** The onContext hooks, public and private, in list order. */
export const contextHooksOf = <Ctx>(
  plugins: ReadonlyArray<Plugin<Ctx> & Partial<ExecutionPlugin<Ctx>>>,
): ReadonlyArray<ExecutionPlugin<Ctx>[typeof ON_EXECUTION]> =>
  plugins.flatMap(({ onContext, [ON_EXECUTION]: onExecution }) => [
    ...(onContext
      ? [
          (ctx: Ctx, request: Request, operation: OperationDefinitionNode) =>
            onContext(ctx, request, operation),
        ]
      : []),
    ...(onExecution ? [onExecution] : []),
  ]);
