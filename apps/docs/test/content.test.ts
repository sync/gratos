// The docs' code samples are real files (docs/plan.html D3, "Done when"), checked the way
// examples/orders/test/docs.test.ts checks its docs:
// - every fenced block of content/*.md names the file it quotes (```ts file=<path from the repo
//   root>), and that file holds its lines in a row, at any one indentation;
// - every model sample (content/samples/<name>/) compiles to the schema its page shows beside it:
//   its check passes, as `gratos --check` on it would (the committed schema is what the CLI
//   writes), run in process for all of them on shared sessions (gratos/compile/projects; the
//   codegen:check task runs one sample through the CLI itself), and the code sample the page
//   shows (src/generated/content.json's CodeSample) is the whole sample file beside the whole
//   schema;
// - every model sample typechecks under its own strict config (`tsc --noEmit`, the repo's
//   TypeScript 7): the CLI reports only the diagnostics it needs, so a sample can compile to its
//   schema and still fail tsc. The counterexamples (content/counterexamples/) are wrong on purpose,
//   and have no config.
// - every changelog entry starts with what changed, not with Changesets' credit (`#26 f8df936
//   Thanks @sync! - …`): its pull request and commit links end the entry, on their own line.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { Predicate } from "effect";
import { runProjects } from "gratos/compile/projects";
import { beforeAll, describe, expect, it } from "vitest";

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

/**
 * A tagged block, also inside a list item: its fences share an indentation and a length (four
 * backticks when the code holds a fence of its own, as a schema whose descriptions quote GraphQL).
 */
const FENCE = /^( *)(`{3,})(\w+) file=(\S+)\n([\s\S]*?)\n\1\2$/gm;

/** A fence line. */
const ANY_FENCE = /^ *```/m;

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
    lang: match[3] ?? "",
    file: match[4] ?? "",
    code: match[5] ?? "",
    line: text.slice(0, match.index).split("\n").length,
  }));
};

const blocks = pages.flatMap(blocksOf);

const SAMPLES = "apps/docs/content/samples/";

const run = promisify(execFile);

describe("the docs' code blocks", () => {
  it("are on every page that the navigation lists", () => {
    const index = readIndex();
    expect(pages.toSorted()).toEqual(index.pages.map((page) => `${page.slug}.md`).toSorted());
  });

  it.each(pages)("%s: every block names the file it quotes", (page) => {
    const text = readFileSync(join(contentDir, page), "utf8");
    // Without its tagged blocks, the page has no fence left.
    expect(text.replaceAll(FENCE, "")).not.toMatch(ANY_FENCE);
  });

  it.each(blocks.map((block) => [`${block.page}:${block.line} ${block.file}`, block] as const))(
    "%s is quoted verbatim",
    (_name, block) => {
      expect(quotes(read(block.file), block.code), block.code).toBe(true);
    },
  );
});

/** A model sample's tsconfig. */
const tsconfigOf = (name: string) => join(contentDir, "samples", name, "tsconfig.json");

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

  // The CLI's check, for every sample at once: it compiles each one and fails when the committed
  // schema (and schema.ts) differ from what it would write.
  let checked: ReadonlyMap<string, { readonly failed: boolean; readonly output: string }>;
  const index = readIndex();
  // About 4 s alone; more beside the other packages' tests, which `pnpm check` runs at the same
  // time (the orders dev loop's among them), so a minute rather than the default 10 s.
  beforeAll(async () => {
    const runs = await runProjects(names.map(tsconfigOf), { check: true });
    checked = new Map(runs.map((run) => [run.tsconfig, run]));
  }, 60_000);

  it.each(names)("%s compiles to the schema its page shows", (name) => {
    const result = checked.get(tsconfigOf(name));
    expect(result, name).toBeDefined();
    expect(result?.failed, result?.output).toBe(false);
    {
      // A page shows it as a code sample (a TypeScript block, then the schema block): the whole
      // sample beside the whole schema it compiles to, not an excerpt. The index holds it so.
      const sdlFile = `${SAMPLES}${name}/generated/schema.graphql`;
      const indexed = index.samples.find((sample) => sample.id === name);
      expect(indexed?.sdlFile).toBe(sdlFile);
      expect(indexed?.sdl).toBe(read(sdlFile).trimEnd());
      expect(indexed?.file.startsWith(`${SAMPLES}${name}/`)).toBe(true);
      expect(indexed?.typescript).toBe(read(indexed?.file ?? "").trimEnd());
    }
  });
});

/** The model samples tsc skips, and why. */
const UNTYPECHECKED = new Map([
  [
    "schema-merging",
    "it imports @graphql-tools/schema, which its page installs and this app does not",
  ],
]);

describe("the model samples' types", () => {
  const names = sampleNames();

  it("skip only samples that exist", () => {
    expect([...UNTYPECHECKED.keys()].filter((name) => !names.includes(name))).toEqual([]);
  });

  // One tsc process per sample, a few at a time.
  it.concurrent.each(names.filter((name) => !UNTYPECHECKED.has(name)))(
    "%s typechecks under its own config",
    async (name) => {
      const output = await run(
        join(appDir, "node_modules/.bin/tsc"),
        ["--noEmit", "-p", join(contentDir, "samples", name, "tsconfig.json")],
        { cwd: appDir },
      ).then(
        ({ stdout }) => stdout,
        (error: unknown) =>
          Predicate.hasProperty(error, "stdout") && typeof error.stdout === "string"
            ? error.stdout || String(error)
            : String(error),
      );
      expect(output).toBe("");
    },
  );
});

describe("the changelog", () => {
  const entries = readIndex().changelog.flatMap((release) =>
    [...release.html.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => match[1] ?? ""),
  );

  it("has entries with a credit, so the rest checks something", () => {
    expect(entries.some((entry) => entry.includes('class="changelog-meta"'))).toBe(true);
  });

  it("starts every entry with what changed", () => {
    const credited = entries.filter((entry) => {
      const text = entry.replace(/^<p>/, "").trimStart();
      return /^(?:<a\b|#\d)/.test(text) || entry.includes("Thanks");
    });
    expect(credited).toEqual([]);
  });
});
