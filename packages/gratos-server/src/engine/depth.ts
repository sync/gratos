import { Kind } from "graphql";
import type { DocumentNode, FragmentDefinitionNode, SelectionSetNode } from "graphql";

/** The deepest field nesting of a selection set (a leaf field at the root has depth 1). */
export const selectionDepth = (document: DocumentNode, selectionSet: SelectionSetNode): number => {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }
  // Fragment depths already measured. A depth is remembered only when its measure cut no cycle:
  // a cut depends on the fragments on the current path, so that depth may differ elsewhere.
  // (Validation rejects fragment cycles, so under the core every depth is remembered, and a
  // fragment spread many times is measured once instead of once per spread.)
  const measured = new Map<string, number>();
  let cuts = 0;
  const depthOf = (set: SelectionSetNode, seen: ReadonlySet<string>): number => {
    let deepest = 0;
    for (const selection of set.selections) {
      switch (selection.kind) {
        case Kind.FIELD:
          deepest = Math.max(
            deepest,
            1 + (selection.selectionSet === undefined ? 0 : depthOf(selection.selectionSet, seen)),
          );
          break;
        case Kind.INLINE_FRAGMENT:
          deepest = Math.max(deepest, depthOf(selection.selectionSet, seen));
          break;
        case Kind.FRAGMENT_SPREAD: {
          const name = selection.name.value;
          const known = measured.get(name);
          if (known !== undefined) {
            deepest = Math.max(deepest, known);
            break;
          }
          const fragment = fragments.get(name);
          if (fragment === undefined) {
            break;
          }
          if (seen.has(name)) {
            cuts += 1;
            break;
          }
          const cutsBefore = cuts;
          const depth = depthOf(fragment.selectionSet, new Set([...seen, name]));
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
  return depthOf(selectionSet, new Set());
};
