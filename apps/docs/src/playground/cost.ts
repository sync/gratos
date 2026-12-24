// The playground's cost estimate (docs/plan.html D7): an upper bound on the work, and the size of
// the answer, of an operation, computed before it runs. Depth and page size alone do not bound the
// total: 50 pages, each with 50 related pages and their HTML, is about 44 MiB of JSON at a depth
// of 6. The estimate walks the selected operation, fragments included, with the request's
// variables:
//
// - every field costs 1, but a field whose value can be large (a page's HTML, a sample's
//   highlighted source: FIELD_COSTS in limits.ts) costs its size in KiB;
// - a list multiplies the cost of each item by its length: a connection's edges by the
//   connection's `first` (a literal or a variable; MAX_PAGE_SIZE when it is missing, null or
//   larger), any other list by MAX_PAGE_SIZE;
// - every field counts, so each alias of a field counts again, and so does a field selected twice;
//   a deferred fragment and a streamed list count as if they were not deferred, and so does a
//   field under @skip or @include.
//
// The server refuses an operation whose estimate is over PLAYGROUND_LIMITS.maxCost (maxCost(), in
// src/playground/server.ts), and the content pipeline links no block that costs more
// (playgroundProblems, in src/playground/rules.ts). No import of the server: the pipeline runs it.
import type { ExecuteInput } from "gratos-server";
import { getField, isCompositeType, Kind, rootType, unwrapType } from "gratos-server/graphql";
import type {
  CompositeType,
  Document,
  Field,
  Fragment,
  Operation,
  Schema,
  SelectionSet,
  TypeRef,
  Value,
} from "gratos-server/graphql";

import { FIELD_COSTS, MAX_PAGE_SIZE, WORK_COSTS } from "./limits.ts";

/** A field's cost: its size (FIELD_COSTS) or its work (WORK_COSTS); every other field costs 1. */
const fieldCosts = new Map<string, number>([
  ...Object.entries(FIELD_COSTS),
  ...Object.entries(WORK_COSTS),
]);

/** Whether a type is a list, non-null or not. */
const isList = (type: TypeRef): boolean =>
  (type.kind === Kind.NonNullType ? type.type : type).kind === Kind.ListType;

/**
 * The estimated cost of `operation` (see the top of this file), with `variables` as the request
 * sent them. The document is assumed valid: a field or fragment the schema lacks costs 1.
 */
export const operationCost = (
  schema: Schema,
  document: Document,
  operation: Operation,
  variables: ExecuteInput["variables"] = undefined,
): number => {
  const fragments = new Map<string, Fragment>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment) {
      fragments.set(definition.name, definition);
    }
  }
  const defaults = new Map<string, Value>();
  for (const definition of operation.variables) {
    if (definition.defaultValue !== null) {
      defaults.set(definition.name, definition.defaultValue);
    }
  }

  /** The length of a list a connection's `first` asks for: at most MAX_PAGE_SIZE. */
  const firstOf = (field: Field): number => {
    const argument = field.arguments.find((node) => node.name === "first");
    let value: unknown;
    if (argument?.value.kind === Kind.Int) {
      value = Number(argument.value.value);
    } else if (argument?.value.kind === Kind.Variable) {
      const name = argument.value.name;
      const given =
        variables !== undefined && Object.hasOwn(variables, name) ? variables[name] : undefined;
      const fallback = defaults.get(name);
      value = given === undefined && fallback?.kind === Kind.Int ? Number(fallback.value) : given;
    }
    return typeof value === "number" && Number.isInteger(value)
      ? Math.min(Math.max(value, 0), MAX_PAGE_SIZE)
      : MAX_PAGE_SIZE;
  };

  // A fragment's cost depends on its type and on the length of the edges it may reach (the
  // connection above it): measured once per pair, so a fragment spread many times is walked once.
  const measured = new Map<string, number>();

  const selectionCost = (set: SelectionSet, parent: CompositeType, edges: number): number => {
    let total = 0;
    for (const selection of set.selections) {
      switch (selection.kind) {
        case Kind.Field:
          total += fieldCost(selection, parent, edges);
          break;
        case Kind.InlineFragment: {
          const type =
            selection.typeCondition === null ? parent : schema.types.get(selection.typeCondition);
          total += selectionCost(
            selection.selectionSet,
            isCompositeType(type) ? type : parent,
            edges,
          );
          break;
        }
        case Kind.FragmentSpread: {
          const fragment = fragments.get(selection.name);
          if (fragment === undefined) {
            total += 1;
            break;
          }
          const key = `${fragment.name}:${String(edges)}`;
          let cost = measured.get(key);
          if (cost === undefined) {
            // Validation refuses a fragment cycle; a cycle met here costs nothing more.
            measured.set(key, 0);
            const type = schema.types.get(fragment.typeCondition);
            cost = selectionCost(
              fragment.selectionSet,
              isCompositeType(type) ? type : parent,
              edges,
            );
            measured.set(key, cost);
          }
          total += cost;
          break;
        }
      }
    }
    return total;
  };

  const fieldCost = (node: Field, parent: CompositeType, edges: number): number => {
    const definition = getField(schema, parent, node.name);
    if (definition === undefined) {
      return 1;
    }
    const weight = fieldCosts.get(`${parent.name}.${definition.name}`) ?? 1;
    // A connection's edges are as long as its `first`; any other list, MAX_PAGE_SIZE.
    const length = !isList(definition.type)
      ? 1
      : definition.name === "edges" && parent.name.endsWith("Connection")
        ? edges
        : MAX_PAGE_SIZE;
    if (node.selectionSet === null) {
      return weight * length;
    }
    const type = schema.types.get(unwrapType(definition.type));
    if (!isCompositeType(type)) {
      return weight * length;
    }
    // The `edges` under this field are as long as its own `first`.
    const below = definition.argumentMap.has("first") ? firstOf(node) : MAX_PAGE_SIZE;
    return weight + length * selectionCost(node.selectionSet, type, below);
  };

  const root = rootType(schema, operation.operation);
  return root === undefined ? 0 : selectionCost(operation.selectionSet, root, MAX_PAGE_SIZE);
};
