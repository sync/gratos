// The docs' code samples are real files (docs/plan.html D3, "Done when"), checked the way
// examples/orders/test/docs.test.ts checks its docs:
// - every fenced block of content/*.md names the file it quotes (```ts file=<path from the repo
//   root>), and that file holds its lines in a row, at any one indentation;
// - every model sample (content/samples/<name>/) compiles with the gratos CLI to the schema its
//   page shows beside it: `gratos --check` on the sample passes (the committed schema is what the
//   CLI writes), and the code sample the page shows (src/generated/content.json's CodeSample) is
//   the whole sample file beside the whole schema.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sampleNames } from "../scripts/samples.ts";
import { readIndex } from "../src/services/Content.ts";

const appDir = join(import.meta.dirname, "..");
const repoRoot = join(appDir, "..", "..");
const contentDir = join(appDir, "content");

interface Block {
  readonly page: string;
  readonly lang: string;
  readonly file: string;
  readonly code: string;
  /** The line of the opening fence, for the failure message. */
  readonly line: number;
}

/** A tagged block, also inside a list item: its fences share an indentation. */
const FENCE = /^( *)```(\w+) file=(\S+)\n([\s\S]*?)\n\1```$/gm;

/** Every opening fence, tagged or not. */
const ANY_FENCE = /^ *```/gm;

const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** The lines of a block, with the indentation they share removed. */
const dedent = (code: string): Array<string> => {
  const lines = code.split("\n");
  const margin = Math.min(
    ...lines.filter((line) => line.trim() !== "").map((line) => indentOf(line)),
  );
  return lines.map((line) => (line.trim() === "" ? "" : line.slice(margin)));
};

/**
 * True when `text` holds the lines of `snippet` in a row, each shifted by the same indentation
 * (blank lines match blank lines): examples/orders/test/docs.test.ts's matcher.
 */
const quotes = (text: string, snippet: string): boolean => {
  const body = dedent(snippet);
  const lines = text.split("\n");
  return lines.some((first, start) => {
    if (body[0] === undefined || !first.endsWith(body[0])) {
      return false;
    }
    const prefix = first.slice(0, first.length - body[0].length);
    if (prefix.trim() !== "") {
      return false;
    }
    return body.every((line, offset) => {
      const actual = lines[start + offset];
      return line === "" ? actual?.trim() === "" : actual === prefix + line;
    });
  });
};

const pages = readdirSync(contentDir).filter((name) => name.endsWith(".md"));

const blocksOf = (page: string): Array<Block> => {
  const text = readFileSync(join(contentDir, page), "utf8");
  return [...text.matchAll(FENCE)].map((match) => ({
    page,
    lang: match[2] ?? "",
    file: match[3] ?? "",
    code: match[4] ?? "",
    line: text.slice(0, match.index).split("\n").length,
  }));
};

const blocks = pages.flatMap(blocksOf);

const SAMPLES = "apps/docs/content/samples/";

describe("the docs' code blocks", () => {
  it("are on every page that the navigation lists", () => {
    const index = readIndex();
    expect(pages.toSorted()).toEqual(index.pages.map((page) => `${page.slug}.md`).toSorted());
    expect(blocks.length).toBeGreaterThan(30);
  });

  it.each(pages)("%s: every block names the file it quotes", (page) => {
    const text = readFileSync(join(contentDir, page), "utf8");
    // Each tagged block has two fences, its opening and its closing one.
    expect([...text.matchAll(ANY_FENCE)].length).toBe(blocksOf(page).length * 2);
  });

  it.each(blocks.map((block) => [`${block.page}:${block.line} ${block.file}`, block] as const))(
    "%s is quoted verbatim",
    (_name, block) => {
      expect(quotes(read(block.file), block.code), block.code).toBe(true);
    },
  );
});

describe("the model samples", () => {
  const names = sampleNames();

  it("are the samples the pages show", () => {
    const shown = new Set(
      blocks.flatMap((block) =>
        block.file.startsWith(SAMPLES)
          ? [block.file.slice(SAMPLES.length).split("/")[0] ?? ""]
          : [],
      ),
    );
    expect([...shown].toSorted((a, b) => a.localeCompare(b))).toEqual(names);
  });

  it.each(names)("%s compiles with the gratos CLI to the schema its page shows", (name) => {
    // The CLI's own check: it compiles the sample and fails when the committed schema (and
    // schema.ts) differ from what it would write.
    execFileSync(
      join(appDir, "node_modules/.bin/gratos"),
      ["--check", "--tsconfig", join(contentDir, "samples", name, "tsconfig.json")],
      { cwd: appDir, stdio: "pipe" },
    );
    // A page shows it as a code sample (a TypeScript block, then the schema block): the whole
    // sample beside the whole schema it compiles to, not an excerpt. The index holds it so.
    const sdlFile = `${SAMPLES}${name}/generated/schema.graphql`;
    const indexed = readIndex().samples.find((sample) => sample.id === name);
    expect(indexed?.sdlFile).toBe(sdlFile);
    expect(indexed?.sdl).toBe(read(sdlFile).trimEnd());
    expect(indexed?.file.startsWith(`${SAMPLES}${name}/`)).toBe(true);
    expect(indexed?.typescript).toBe(read(indexed?.file ?? "").trimEnd());
  });
});
