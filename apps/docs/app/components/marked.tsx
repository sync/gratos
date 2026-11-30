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
  const parts: Array<ReactNode> = [];
  let at = 0;
  while (at < text.length) {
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
    parts.push(text.slice(at, next), <mark key={next}>{text.slice(next, next + length)}</mark>);
    at = next + length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
