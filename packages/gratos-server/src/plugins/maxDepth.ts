// maxDepth(limit): refuses an operation whose selection (following fragments) is nested deeper
// than `limit` fields, with a 400 before anything runs. The depth is computed once per operation
// (`operationKey`).
import { gqlError } from "../core/errors.ts";
import type { Plugin } from "../core/types.ts";
import { selectionDepth } from "../engine/depth.ts";

export const maxDepth = (limit: number): Plugin => {
  const depths = new WeakMap<object, number>();
  return {
    name: "maxDepth",
    onExecute: ({ operation, document, operationKey }) => {
      let depth = depths.get(operationKey);
      if (depth === undefined) {
        depth = selectionDepth(document, operation.selectionSet);
        depths.set(operationKey, depth);
      }
      if (depth > limit) {
        throw gqlError(
          `The operation is nested ${depth} levels deep; the limit is ${limit}.`,
          400,
          {
            code: "MAX_DEPTH_EXCEEDED",
          },
        );
      }
      return undefined;
    },
  };
};
