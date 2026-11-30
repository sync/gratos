// The palette's and /search's highlighting (app/components/marked.tsx, docs/plan.html D6): each
// term of the query is marked, as the index reads the query (src/services/searchQuery.ts): at
// most 8 terms, from at most 200 characters, so a pasted 20,000-character query is not split
// whole for each title.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Marked } from "../app/components/marked.tsx";

const marks = (html: string) => [...html.matchAll(/<mark>([^<]*)<\/mark>/g)].map((m) => m[1]);

describe("Marked", () => {
  it("marks each term, the longest at a shared start, and escapes the rest", () => {
    const html = renderToStaticMarkup(<Marked text="Relay & relay-compiler" query="relay rel" />);
    expect(html).toBe("<mark>Relay</mark> &amp; <mark>relay</mark>-compiler");
  });

  it("marks the original text when lower-casing changes its length", () => {
    // "İ" lower-cases to two code units ("i̇"): an offset found in the lower-cased text is one
    // past the original's, so a slice of the original at it would mark "elay".
    expect(renderToStaticMarkup(<Marked text="İ Relay" query="relay" />)).toBe(
      "İ <mark>Relay</mark>",
    );
    expect(renderToStaticMarkup(<Marked text="İstanbul İ" query="i̇stanbul i̇" />)).toBe(
      "<mark>İstanbul</mark> <mark>İ</mark>",
    );
  });

  it("marks at most 8 terms of the query, as the index reads it", () => {
    const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    const html = renderToStaticMarkup(<Marked text={words.join(" ")} query={words.join(" ")} />);
    expect(marks(html)).toEqual(words.slice(0, 8));
  });

  it("reads only the first 200 characters of a 20,200-character query", () => {
    const query = `${"x".repeat(199)} relay ${"y".repeat(20_000)}`;
    const html = renderToStaticMarkup(<Marked text="Relay" query={query} />);
    expect(marks(html)).toEqual([]);
  });
});
