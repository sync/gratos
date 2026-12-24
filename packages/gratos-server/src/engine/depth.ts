import { Kind } from "@dblechoc/gqqql/ast";
import type { Document, Fragment, SelectionSet } from "@dblechoc/gqqql/ast";

/** The document's fragments, by name. */
export const fragmentsOf = (document: Document): ReadonlyMap<string, Fragment> => {
  const fragments = new Map<string, Fragment>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment) {
      fragments.set(definition.name, definition);
    }
  }
  return fragments;
};

/**
 * The deepest nesting of the fields `counts` accepts, in a selection set and the fragments it
 * spreads.
 */
export const nesting = (
  fragments: ReadonlyMap<string, Fragment>,
  selectionSet: SelectionSet,
  counts: (field: string) => boolean,
): number => {
  // Fragment depths already measured. A depth is remembered only when its measure cut no cycle:
  // a cut depends on the fragments on the current path, so that depth may differ elsewhere.
  // (Validation rejects fragment cycles, so under the core every depth is remembered, and a
  // fragment spread many times is measured once instead of once per spread.)
  const measured = new Map<string, number>();
  const path = new Set<string>();
  let cuts = 0;
  const depthOf = (set: SelectionSet): number => {
    let deepest = 0;
    for (const selection of set.selections) {
      switch (selection.kind) {
        case Kind.Field:
          deepest = Math.max(
            deepest,
            (counts(selection.name) ? 1 : 0) +
              (selection.selectionSet === null ? 0 : depthOf(selection.selectionSet)),
          );
          break;
        case Kind.InlineFragment:
          deepest = Math.max(deepest, depthOf(selection.selectionSet));
          break;
        case Kind.FragmentSpread: {
          const { name } = selection;
          const known = measured.get(name);
          if (known !== undefined) {
            deepest = Math.max(deepest, known);
            break;
          }
          const fragment = fragments.get(name);
          if (fragment === undefined) {
            break;
          }
          if (path.has(name)) {
            cuts += 1;
            break;
          }
          const cutsBefore = cuts;
          path.add(name);
          const depth = depthOf(fragment.selectionSet);
          path.delete(name);
          if (cuts === cutsBefore) {
            measured.set(name, depth);
          }
          deepest = Math.max(deepest, depth);
          break;
        }
      }
    }
    return deepest;
  };
  return depthOf(selectionSet);
};

const everyField = (): boolean => true;

/** The deepest field nesting of a selection set (a leaf field at the root has depth 1). */
export const selectionDepth = (document: Document, selectionSet: SelectionSet): number =>
  nesting(fragmentsOf(document), selectionSet, everyField);
