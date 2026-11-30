// A search hit's title with the query's terms marked: the palette's and /search's.
import type { ReactNode } from "react";

import { termsOf } from "../../src/services/searchQuery.ts";

/**
 * `text`, with each term of `query` marked (React escapes it all): the terms the index reads, at
 * most 8 from the query's first 200 characters.
 */
export function Marked({ text, query }: { readonly text: string; readonly query: string }) {
  const terms = termsOf(query);
  if (terms.length === 0) {
    return <>{text}</>;
  }
  const lower = text.toLowerCase();
  // Lower-casing can change a character's length ("İ" becomes "i̇"): matches are found in `lower`,
  // and each lower-cased code unit maps back to the start and end of the character it came from.
  const startOf: Array<number> = [];
  const endOf: Array<number> = [];
  let index = 0;
  for (const char of text) {
    // A character's lower case has the same length in context (only final sigma reads its
    // context, and both sigmas are one unit long).
    for (let unit = 0; unit < char.toLowerCase().length; unit += 1) {
      startOf.push(index);
      endOf.push(index + char.length);
    }
    index += char.length;
  }
  const parts: Array<ReactNode> = [];
  let at = 0;
  let marked = 0;
  while (at < lower.length) {
    let next = -1;
    let length = 0;
    for (const term of terms) {
      const found = lower.indexOf(term, at);
      if (
        found !== -1 &&
        (next === -1 || found < next || (found === next && term.length > length))
      ) {
        next = found;
        length = term.length;
      }
    }
    if (next === -1) {
      break;
    }
    at = next + length;
    // A match that starts inside a character already marked marks only what follows it.
    const start = Math.max(startOf[next] ?? next, marked);
    const end = endOf[at - 1] ?? at;
    if (end > start) {
      parts.push(text.slice(marked, start), <mark key={start}>{text.slice(start, end)}</mark>);
      marked = end;
    }
  }
  parts.push(text.slice(marked));
  return <>{parts}</>;
}
