// What `content:check` prints when the committed index is stale (scripts/firstDifference.ts): the
// JSON path of the first difference, the page it is in, an excerpt of both texts there, and both
// lengths.
import { describe, expect, it } from "vitest";

import { describeDifference } from "../scripts/firstDifference.ts";

/** An index of two pages, written as scripts/content.ts writes it. */
const indexOf = (relayHtml: string): string =>
  `${JSON.stringify(
    {
      pages: [
        { slug: "getting-started", title: "Getting started", html: "<p>Install it.</p>" },
        { slug: "relay", title: "Relay", html: relayHtml },
      ],
      changelog: [],
    },
    null,
    2,
  )}\n`;

describe("describeDifference", () => {
  it("names the path, the page, an excerpt of both texts and both lengths", () => {
    const expected = indexOf("<p>Relay reads a Gratos schema, with @defer and @stream.</p>");
    const actual = indexOf("<p>Relay reads a Gratos schema, with @defer.</p>");
    expect(describeDifference(expected, actual)).toBe(
      [
        'First difference at pages[1].html (page "relay"), character 43:',
        "  expected: …Relay reads a Gratos schema, with @defer and @stream.</p>",
        "  actual:   …Relay reads a Gratos schema, with @defer.</p>",
        `Lengths: expected ${expected.length}, actual ${actual.length}.`,
      ].join("\n"),
    );
  });

  it("names a value one side lacks as missing", () => {
    const expected = JSON.stringify({ pages: [{ slug: "relay" }, { slug: "relay-ssr" }] });
    const actual = JSON.stringify({ pages: [{ slug: "relay" }] });
    expect(describeDifference(expected, actual)).toContain(
      'First difference at pages[1] (page "relay-ssr"), character 0:\n  expected: {"slug":"relay-ssr"}\n  actual:   (missing)',
    );
  });

  it("shows both values as JSON when their types differ", () => {
    const expected = JSON.stringify({ pages: [{ slug: "relay", order: 2 }] });
    const actual = JSON.stringify({ pages: [{ slug: "relay", order: "2" }] });
    expect(describeDifference(expected, actual)).toContain(
      'First difference at pages[0].order (page "relay"), character 0:\n  expected: 2\n  actual:   "2"',
    );
  });

  it("falls back to the first character when the file is not JSON, or is missing", () => {
    expect(describeDifference('{"pages":[]}\n', '{"pages":[]\n<<<<<<< HEAD\n')).toBe(
      [
        "First difference at character 11 (line 1; the file is not JSON):",
        String.raw`  expected: {"pages":[]}\n`,
        String.raw`  actual:   {"pages":[]\n<<<<<<< HEAD\n`,
        "Lengths: expected 13, actual 25.",
      ].join("\n"),
    );
    expect(describeDifference("{}\n", undefined)).toBe(
      "The file is missing.\nLengths: expected 3, actual none (no file).",
    );
  });
});
