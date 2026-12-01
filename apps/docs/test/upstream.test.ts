// Grats' reference pages, adapted (docs/plan.html D4). content/upstream.json lists every page of
// upstream's docs (packages/gratos/llm-docs/, vendored from Grats v0.0.36, outside its gratos/
// folder) once: adapted, with the page of this site that adapts it, or dropped, with the reason.
// This test checks:
// - the list is complete, each upstream page listed exactly once, and every page of the
//   Resolvers, Docblock tags, Guides and FAQ sections is an adapted one;
// - no page of the site, adapted or Gratos' own, and not the home page, says "grats" where it
//   means Gratos (docs/plan.html, "Gratos names"): the allowlist below names each use of "grats"
//   that stays (credit, history, upstream links and the migration lines), and why;
// - no adapted page documents a CLI feature Gratos removed (`--watch`, `--fix`, `locate`, the
//   editor plugin). Only the CLI page names the removed features, each in a sentence that says
//   `gratos` has no such thing, and it names all of them;
// - the counterexamples the pages show (content/counterexamples/) are rejected by gratos.
// The pages carry no credit line of their own: every page's footer credits Grats and links to
// /license, which quotes upstream's MIT notice whole. test/pages.test.ts checks both.
import { execFile } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";

import { Predicate, Schema } from "effect";
import { afterAll, describe, expect, it } from "vitest";

const appDir = join(import.meta.dirname, "..");
const contentDir = join(appDir, "content");
const upstreamDir = join(appDir, "..", "..", "packages", "gratos", "llm-docs");

/**
 * Each upstream page: the slug of the site page that adapts it, or the reason it is dropped. The
 * lists are arrays of entries, not objects, so a page listed twice survives JSON parsing.
 */
const Manifest = Schema.Struct({
  adapted: Schema.Array(Schema.Struct({ upstream: Schema.String, page: Schema.String })),
  dropped: Schema.Array(Schema.Struct({ upstream: Schema.String, reason: Schema.String })),
});
const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(join(contentDir, "upstream.json"), "utf8"),
);

const Nav = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({ title: Schema.String, pages: Schema.Array(Schema.String) }),
  ),
});
const nav = Schema.decodeUnknownSync(Schema.fromJsonString(Nav))(
  readFileSync(join(contentDir, "nav.json"), "utf8"),
);

/** Every upstream page, as a path in llm-docs/ (Gratos' own folder, gratos/, excluded). */
const byName = (a: string, b: string): number => a.localeCompare(b);

const upstreamPages = readdirSync(upstreamDir, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".md") && !path.startsWith("gratos/"))
  .toSorted(byName);

/** The site's pages that adapt an upstream page, each once. */
const adaptedSlugs = [...new Set(manifest.adapted.map((entry) => entry.page))];

const read = (slug: string): string => readFileSync(join(contentDir, `${slug}.md`), "utf8");

/** Links to upstream: its site and its author's repositories. */
const UPSTREAM_LINK = /\]\(https:\/\/(?:grats\.capt\.dev|github\.com\/captbaritone)\/[^)]*\)/g;

/**
 * Every use of "grats" that stays on a page, and why, on the pages named (every page when none
 * is). Each is removed before the check.
 */
const ALLOWED: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly why: string;
  readonly pages?: ReadonlyArray<string>;
}> = [
  {
    pattern:
      /Grats' \[[^\]]+\]\(https:\/\/(?:grats\.capt\.dev|github\.com\/captbaritone)\/[^)]*\)/g,
    why: "a link to a page or an example of Grats itself",
  },
  {
    pattern: /Gratos keeps the design principles of Grats, which its author set out for it\./g,
    why: "quoted history: whose principles these are",
    pages: ["design-principles"],
  },
  {
    pattern:
      /Gratos runs Grats' own fixtures beside its own|Their snapshots are Grats', with Grats' messages/g,
    why: "quoted history: the tests Gratos inherits",
    pages: ["testing-strategy"],
  },
  {
    pattern:
      /Gratos is \[Grats\]\(https:\/\/grats\.capt\.dev\) \(its last TypeScript release, v0\.0\.36\)|If you know Grats/g,
    why: "quoted history: what Gratos is a port of",
    pages: ["getting-started"],
  },
];

/** Each counterexample, and the error gratos rejects it with (the reason its page gives). */
const REJECTED = new Map([
  ["inferred-type.ts", "Expected GraphQL field to have an explicit return type."],
  ["method-wrapper.ts", "Expected GraphQL field to have an explicitly defined type annotation."],
  ["structural-alias.ts", "Unable to resolve type reference."],
  ["structural-author.ts", "Unexpected type literal."],
]);

/** The CLI features Gratos removed (packages/gratos/llm-docs/gratos/differences.md, "Removed"). */
const REMOVED: ReadonlyArray<RegExp> = [
  /--watch(?![-\w])/,
  /--fix\b/,
  /\b(?:grats|gratos) locate\b|`locate`/,
  /initTsPlugin|language-service plugin|TypeScript plugin|editor plugin/,
  /dist\/src\/cli\.js/,
];

/**
 * The CLI page's sentences that say a removed feature is not in Gratos, one per feature. They are
 * removed before the check, on that page only.
 */
const SAYS_REMOVED: ReadonlyArray<RegExp> = [
  /`gratos` has no `--watch`/g,
  /`gratos` has no `--fix`/g,
  /`gratos` has no `locate` command/g,
  /`gratos` has no editor plugin/g,
];

/** The migration lines: each an exact sentence, allowed on its pages only. */
const KEY_MIGRATION =
  "Before 0.4.0, the key was `grats`: on an earlier version, keep `grats` until you upgrade, then rename it.";
/** The migration line beside the code that reads directives: where they were before 0.4.0. */
const DIRECTIVES_MIGRATION = "Before 0.4.0, directives were under `extensions.grats`.";
const MIGRATION_LINES: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["configuration", [KEY_MIGRATION]],
  ["getting-started", [KEY_MIGRATION]],
  ["strict-semantic-nullability", [KEY_MIGRATION]],
  ["permissions", [DIRECTIVES_MIGRATION]],
  ["directive-annotations", [DIRECTIVES_MIGRATION]],
]);

/** The text of a page that may not say the old name: no upstream link, no allowed use. */
const checkedText = (slug: string, text: string): string =>
  ALLOWED.reduce(
    (rest, { pattern, pages }) =>
      pages === undefined || pages.includes(slug) ? rest.replaceAll(pattern, "") : rest,
    (MIGRATION_LINES.get(slug) ?? []).reduce((rest, line) => rest.replaceAll(line, ""), text),
  ).replaceAll(UPSTREAM_LINK, "]()");

/** Each line of `text` where `pattern` matches, with its line number. */
const linesMatching = (text: string, pattern: RegExp): Array<string> =>
  text.split("\n").flatMap((line, index) => (pattern.test(line) ? [`${index + 1}: ${line}`] : []));

describe("Grats' pages", () => {
  it("are each adapted or dropped, once", () => {
    const listed = [...manifest.adapted, ...manifest.dropped]
      .map((entry) => entry.upstream)
      .toSorted(byName);
    // A page listed twice, in one list or in both, makes `listed` longer than `upstreamPages`.
    expect(listed).toEqual(upstreamPages);
  });

  it("are dropped with a reason", () => {
    for (const { reason } of manifest.dropped) {
      expect(reason.trim()).not.toBe("");
    }
  });

  it("are adapted into every page of their sections", () => {
    const sections = new Set(["Resolvers", "Docblock tags", "Guides", "FAQ"]);
    const pages = nav.sections
      .filter((section) => sections.has(section.title))
      .flatMap((section) => section.pages);
    const listed = new Set(nav.sections.flatMap((section) => section.pages));
    expect(pages.filter((slug) => !adaptedSlugs.includes(slug))).toEqual([]);
    expect(adaptedSlugs.filter((slug) => !listed.has(slug))).toEqual([]);
  });
});

/** Every page of the site: the adapted ones and Gratos' own. */
const pageSlugs = readdirSync(contentDir)
  .filter((file) => file.endsWith(".md"))
  .map((file) => file.slice(0, -".md".length))
  .toSorted();

describe.each(pageSlugs)("%s", (slug) => {
  it('never says "grats" where it means Gratos', () => {
    expect(linesMatching(checkedText(slug, read(slug)), /grats/i)).toEqual([]);
  });
});

describe("the home page", () => {
  it('never says "grats" where it means Gratos', () => {
    const home = readFileSync(join(import.meta.dirname, "..", "app", "routes", "home.tsx"), "utf8");
    expect(linesMatching(checkedText("home", home), /grats/i)).toEqual([]);
  });
});

describe.each(adaptedSlugs)("%s", (slug) => {
  const text = read(slug);

  it("documents no removed CLI feature", () => {
    const said = slug === "cli" ? SAYS_REMOVED : [];
    const rest = said
      .reduce((page, pattern) => page.replaceAll(pattern, ""), text)
      .replaceAll(UPSTREAM_LINK, "]()");
    expect(REMOVED.flatMap((pattern) => linesMatching(rest, pattern))).toEqual([]);
  });
});

describe("the migration lines", () => {
  it.each([...MIGRATION_LINES])("appear once each on %s", (slug, lines) => {
    const text = read(slug);
    expect(lines.map((line) => text.split(line).length - 1)).toEqual(lines.map(() => 1));
  });
});

describe("the CLI page", () => {
  it("says, once each, that gratos has none of the removed features", () => {
    const text = read("cli");
    expect(SAYS_REMOVED.map((pattern) => text.match(pattern)?.length ?? 0)).toEqual(
      SAYS_REMOVED.map(() => 1),
    );
  });
});

describe("the counterexamples", () => {
  const dir = join(contentDir, "counterexamples");
  const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));
  const pages = readdirSync(contentDir).filter((name) => name.endsWith(".md"));
  const scratch = mkdtempSync(join(tmpdir(), "gratos-counterexamples-"));
  const run = promisify(execFile);

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it("are each shown on a page", () => {
    const shown = pages.flatMap((page) =>
      [
        ...readFileSync(join(contentDir, page), "utf8").matchAll(
          /file=apps\/docs\/content\/counterexamples\/(\S+)/g,
        ),
      ].map((match) => match[1] ?? ""),
    );
    expect([...new Set(shown)].toSorted(byName)).toEqual(files.toSorted(byName));
  });

  it.concurrent.each(files)("%s is rejected by gratos", async (file) => {
    // Alone in a project of its own, as a reader would try it.
    const project = mkdtempSync(join(scratch, "project-"));
    copyFileSync(join(dir, file), join(project, file));
    writeFileSync(
      join(project, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, module: "nodenext", target: "esnext", types: [] },
        include: ["*.ts"],
        gratos: { graphqlSchema: "./schema.graphql", tsSchema: "./schema.ts" },
      }),
    );
    const result = await run(join(appDir, "node_modules/.bin/gratos"), [
      "--tsconfig",
      join(project, "tsconfig.json"),
    ]).then(
      () => ({ failed: false, stderr: "" }),
      (error: unknown) => ({
        failed: true,
        stderr: Predicate.hasProperty(error, "stderr") ? String(error.stderr) : "",
      }),
    );
    expect(result.failed, relative(appDir, join(dir, file))).toBe(true);
    // The error, without its colours: the file, its position, and the expected message.
    const stderr = stripVTControlCharacters(result.stderr);
    expect(stderr).toMatch(new RegExp(`${file}:\\d+:\\d+ - error: `));
    expect(stderr).toContain(REJECTED.get(file) ?? "(no expected error)");
    expect(readdirSync(project).toSorted(byName)).toEqual([file, "tsconfig.json"]);
  });
});
