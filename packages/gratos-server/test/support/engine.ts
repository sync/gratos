import { buildEngineSchema } from "../../src/engine/schema.ts";
import { executeOperation } from "../../src/engine/execute.ts";
import type { ExecuteOptions } from "../../src/engine/execute.ts";
import { parseDocument, selectOperation } from "../../src/engine/documents.ts";
import type { Frame } from "../../src/engine/info.ts";
import type { GratosSchema } from "../../src/index.ts";

/** The engine's context value, for a test that runs the engine itself. */
export const FRAME: Frame = { context: undefined, execution: { operationType: "query" } };

/** Runs a document on the engine, with no server around it. */
export const run = (
  schema: GratosSchema,
  query: string,
  options: Pick<ExecuteOptions, "context" | "variables"> = {},
) => {
  const document = parseDocument(query, 1000);
  const operation = selectOperation(document, undefined);
  if (operation === undefined) {
    throw new Error("no operation");
  }
  return executeOperation({
    ...options,
    schema: buildEngineSchema(schema),
    document,
    operation,
    execution: { operationType: operation.operation },
  });
};
