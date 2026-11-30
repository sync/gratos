// Grats' reference pages, adapted (docs/plan.html D4). content/upstream.json lists every page of
// upstream's docs (packages/gratos/llm-docs/, vendored from Grats v0.0.36, outside its gratos/
// folder) once: adapted into a page of this site, or dropped, with the reason. This test checks:
// - the list is complete, and every page of the Resolvers, Docblock tags, Guides and FAQ sections
//   is an adapted one;
// - every adapted page credits Grats: its last paragraph links each upstream page it adapts;
// - no adapted page says "grats" where it means Gratos, or documents a CLI feature Gratos removed
//   (`--watch`, `--fix`, `locate`, the editor plugin: content/differences.md). The allowlist below
//   names each use of "grats" that stays, and why;
// - the counterexamples the pages show (content/counterexamples/) are rejected by gratos.
// The footer's credit and the /license page's MIT notice are checked by test/pages.test.ts.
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

const Manifest = Schema.Struct({
  adapted: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  dropped: Schema.Record(Schema.String, Schema.String),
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

const adapted = Object.entries(manifest.adapted);

/** An upstream page's URL on grats.capt.dev: its path, without `.md`. */
const upstreamUrl = (path: string): string =>
  `https://grats.capt.dev/docs/${path.replace(/\.md$/, "")}`;

const read = (slug: string): string => readFileSync(join(contentDir, `${slug}.md`), "utf8");

/** The credit: the page's last paragraph. */
const CREDIT = /^Adapted (?:in part )?from Grats' .*\(MIT\)\.\n?$/m;

/** Links to upstream: its site and its author's repositories. */
const UPSTREAM_LINK = /\]\(https:\/\/(?:grats\.capt\.dev|github\.com\/captbaritone)\/[^)]*\)/g;

/** Every use of "grats" that stays on an adapted page, and why. Each is removed before the check. */
const ALLOWED: ReadonlyArray<{ readonly pattern: RegExp; readonly why: string }> = [
  {
    pattern:
      /Grats' \[[^\]]+\]\(https:\/\/(?:grats\.capt\.dev|github\.com\/captbaritone)\/[^)]*\)/g,
    why: "a link to a page or an example of Grats itself",
  },
  { pattern: /`"grats"` key|"grats":|`grats` key/g, why: "the tsconfig key, which stays `grats`" },
  {
    pattern:
      /extensions\.grats|grats\.directives|\bgrats: \{|under a `grats` key|The key stays `grats`/g,
    why: "the namespace of a field's directives in its extensions, which stays `grats`",
  },
  {
    pattern: /based on Grats, https:\/\/grats\.capt\.dev/g,
    why: "the default header of the generated files",
  },
  { pattern: /\bGRATS_DEV\b/g, why: "the example app's environment variable" },
  { pattern: /`printGratsSDL`/g, why: "the compiler's SDL printer, vendored under its own name" },
  {
    pattern: /Gratos keeps the design principles of Grats, which its author set out for it\./g,
    why: "quoted history: whose principles these are",
  },
  {
    pattern: /Gratos runs Grats' own fixtures, vendored unchanged/g,
    why: "quoted history: the tests Gratos inherits",
  },
  {
    pattern: /code written against Grats' generated schemas keeps working/g,
    why: "compatibility with the schemas Grats generates",
  },
  {
    pattern:
      /Gratos is \[Grats\]\(https:\/\/grats\.capt\.dev\) \(its last TypeScript release, v0\.0\.36\)|If you know Grats|\[Coming from Grats\]\(\/docs\/differences\)|as in Grats/g,
    why: "quoted history: what Gratos is a port of",
  },
];

/**
 * Each counterexample, and the error gratos rejects it with (the reason its page gives). The CLI's
 * messages are upstream's, so they name Grats.
 */
const REJECTED = new Map([
  ["inferred-type.ts", "Expected GraphQL field to have an explicit return type."],
  ["method-wrapper.ts", "Expected GraphQL field to have an explicitly defined type annotation."],
  ["structural-alias.ts", "Unable to resolve type reference."],
  ["structural-author.ts", "Unexpected type literal."],
]);

/** The CLI features Gratos removed (content/differences.md, "Removed"). */
const REMOVED: ReadonlyArray<RegExp> = [
  /--watch(?![-\w])/,
  /--fix\b/,
  /\b(?:grats|gratos) locate\b|`locate`/,
  /initTsPlugin|language-service plugin|TypeScript plugin/,
  /dist\/src\/cli\.js/,
];

/** The text of a page that may not say "grats": no credit, no upstream link, no allowed use. */
const checkedText = (text: string): string =>
  ALLOWED.reduce(
    (rest, { pattern }) => rest.replaceAll(pattern, ""),
    text.replace(CREDIT, ""),
  ).replaceAll(UPSTREAM_LINK, "]()");

/** Each line of `text` where `pattern` matches, with its line number. */
const linesMatching = (text: string, pattern: RegExp): Array<string> =>
  text.split("\n").flatMap((line, index) => (pattern.test(line) ? [`${index + 1}: ${line}`] : []));

describe("Grats' pages", () => {
  it("are each adapted or dropped, once", () => {
    const listed = [
      ...adapted.flatMap(([, paths]) => paths),
      ...Object.keys(manifest.dropped),
    ].toSorted(byName);
    expect(listed).toEqual(upstreamPages);
  });

  it("are dropped with a reason", () => {
    for (const reason of Object.values(manifest.dropped)) {
      expect(reason.trim()).not.toBe("");
    }
  });

  it("are adapted into every page of their sections", () => {
    const sections = new Set(["Resolvers", "Docblock tags", "Guides", "FAQ"]);
    const pages = nav.sections
      .filter((section) => sections.has(section.title))
      .flatMap((section) => section.pages);
    const listed = new Set(nav.sections.flatMap((section) => section.pages));
    expect(pages.filter((slug) => !Object.hasOwn(manifest.adapted, slug))).toEqual([]);
    expect(adapted.map(([slug]) => slug).filter((slug) => !listed.has(slug))).toEqual([]);
  });
});

describe.each(adapted.map(([slug, paths]) => [slug, paths] as const))("%s", (slug, paths) => {
  const text = read(slug);

  it("credits Grats, linking each page it adapts", () => {
    const credit = CREDIT.exec(text)?.[0] ?? "";
    expect(credit, "the credit paragraph").not.toBe("");
    expect(text.trimEnd().endsWith(credit.trimEnd()), "the credit ends the page").toBe(true);
    const links = [...credit.matchAll(/\]\((https:[^)]+)\)/g)].map((match) => match[1]);
    expect(links).toEqual(paths.map(upstreamUrl));
  });

  it('never says "grats" where it means Gratos', () => {
    expect(linesMatching(checkedText(text), /grats/i)).toEqual([]);
  });

  it("documents no removed CLI feature", () => {
    const rest = text.replace(CREDIT, "").replaceAll(UPSTREAM_LINK, "]()");
    expect(REMOVED.flatMap((pattern) => linesMatching(rest, pattern))).toEqual([]);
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
        grats: { graphqlSchema: "./schema.graphql", tsSchema: "./schema.ts" },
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
