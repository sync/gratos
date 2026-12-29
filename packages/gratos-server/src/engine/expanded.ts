// What an operation asks for once its fragments are written out: a small document that spreads a
// fragment many times asks for much more than its text shows.
import { Kind } from "@gqqql/ast";
import type { Document, Selection, SelectionSet } from "@gqqql/ast";

import { fragmentsOf } from "./depth.ts";
import { isIncrementalDirective } from "./rules.ts";

/**
 * Sums `weigh` over every selection of a selection set of `document`, those of a fragment counted
 * each time it is spread.
 */
const summing = (
  document: Document,
  weigh: (selection: Selection) => number,
): ((selectionSet: SelectionSet) => number) => {
  const fragments = fragmentsOf(document);
  // Each fragment is walked once, however often it is spread. A cycle, which validation refuses,
  // ends at the fragment being walked, which counts as 0 there.
  const walked = new Map<string, number>();
  const ofFragment = (name: string): number => {
    let sum = walked.get(name);
    if (sum === undefined) {
      walked.set(name, 0);
      const fragment = fragments.get(name);
      sum = fragment === undefined ? 0 : ofSet(fragment.selectionSet);
      walked.set(name, sum);
    }
    return sum;
  };
  const ofSet = (set: SelectionSet): number => {
    let sum = 0;
    for (const selection of set.selections) {
      sum += weigh(selection);
      if (selection.kind === Kind.FragmentSpread) {
        sum += ofFragment(selection.name);
      } else if (selection.selectionSet !== null) {
        sum += ofSet(selection.selectionSet);
      }
    }
    return sum;
  };
  return ofSet;
};

/**
 * How many `@defer` and `@stream` a selection set uses, whatever their `if`, those of a fragment
 * counted each time it is spread.
 */
export const deferredCount = (document: Document, selectionSet: SelectionSet): number =>
  summing(
    document,
    ({ directives }) => directives.filter(isIncrementalDirective).length,
  )(selectionSet);

/** The characters of the names an operation's fields have in its answer, its largest operation's. */
export const fieldNamesLength = (document: Document): number => {
  const namesOf = summing(document, (selection) =>
    selection.kind === Kind.Field ? (selection.alias ?? selection.name).length : 0,
  );
  let longest = 0;
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Operation) {
      longest = Math.max(longest, namesOf(definition.selectionSet));
    }
  }
  return longest;
};
