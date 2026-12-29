// The content pipeline (docs/plan.html D3): turns content/ and both packages' CHANGELOG.md into
// the typed index the Content service serves (src/services/Content.ts), written to
// src/generated/content.json. It runs at build time (`pnpm codegen`, the `content` turbo task,
// after codegen), so the host never loads a markdown parser or a highlighter: production reads
// one JSON file at startup, and pages ship no highlighter either.
//
// - content/nav.json lists the sidebar's sections and their pages, in order; each page is
//   content/<slug>.md, whose h1 is its title and whose first paragraph is its description.
// - Markdown is parsed by marked. Every h2 and h3 gets an anchor (its text, slugified; a repeat
//   gets -1, -2…), and becomes an entry of the page's headings.
// - Every fenced code block names the file it quotes (```ts file=<path from the repo root>), and
//   is highlighted by Shiki with its CSS-variable theme: each token's colour is a var(--shiki-…),
//   so one block serves the light and the dark theme (app/styles/site.css sets both).
// - A TypeScript block from a model sample (content/samples/<name>/) followed by the schema the
//   gratos CLI generates from it (content/samples/<name>/generated/schema.graphql) is one code
//   sample, shown as two tabs (TypeScript, then the schema) and indexed as a CodeSample. Every
//   block and sample has a copy button, and Gratos' docblock tags are marked (class doc-tag).
//   Every sample also has "Try it", which opens its code in the compile playground: its one file,
//   or, for a sample with several, the ones its schema comes from, joined (scripts/sampleCode.ts).
// - A block's caption names its file for a reader (shownFile): a sample's from the sample's folder.
// - A GraphQL block that is one operation the playground runs against the docs schema (it parses,
//   validates, is a query, keeps within the playground's limits, and Run's request body for it
//   does too: src/playground/rules.ts) gets an "Open in playground" link beside Copy, to
//   /playground?query=<its text>. Any other GraphQL block (a schema, several operations, an
//   operation for another schema) gets none, so no link opens a query the playground refuses.
// - A table is wrapped in a region that scrolls sideways when the table is wider than the column,
//   named by its columns and in the tab order, so a keyboard can scroll it (axe's
//   scrollable-region-focusable).
// - A blockquote that starts with **NOTE:**, **INFO:**, **TIP:**, **CAUTION:**, **WARNING:** or
//   **DANGER:** is a callout.
// - Related pages are ranked by the words their titles, descriptions and headings share.
//
// `--check` writes nothing, and fails when the committed index is not what this would write,
// saying where it first differs (scripts/firstDifference.ts).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import { Schema } from "effect";
import { Marked, Renderer } from "marked";
import type { Token, Tokens } from "marked";
import { createCssVariablesTheme, createHighlighter } from "shiki";
import type { ShikiTransformer } from "shiki";

import { ContentIndex } from "../src/services/Content.ts";
import type {
  ChangelogRow,
  HeadingRow,
  PageRow,
  SampleRow,
  SectionRow,
} from "../src/services/Content.ts";

import { codeHref } from "../app/compile/address.ts";
import { playgroundLinkProblems, playgroundSchema } from "../src/playground/rules.ts";
import { anchorOf, slugify } from "./anchors.ts";
import { describeDifference } from "./firstDifference.ts";
import { checkJoined, sampleCode } from "./sampleCode.ts";
import { sampleNames } from "./samples.ts";

const appRoot = new URL("../", import.meta.url);
const repoRoot = new URL("../../", appRoot);
const contentDir = new URL("content/", appRoot);
const target = new URL("src/generated/content.json", appRoot);

/** The packages whose CHANGELOG.md the changelog reads, in the order an entry lists them. */
const PACKAGES = ["gratos", "gratos-server"] as const;

const SAMPLES_DIR = "apps/docs/content/samples/";

/**
 * The name a block's caption shows its file by, for a reader: a sample's file from the sample's
 * folder (`User.ts`, `generated/schema.graphql`), any other content file from its own folder, and
 * the app's other files from the app's root (`app/routes/page.tsx`). Every other file (a package's,
 * the example's) keeps its path from the repository's root.
 */
const shownFile = (file: string): string => {
  const content = /^apps\/docs\/content\/[^/]+\/(.+)$/.exec(file)?.[1];
  if (content !== undefined) {
    return file.startsWith(SAMPLES_DIR) ? content.slice(content.indexOf("/") + 1) : content;
  }
  return file.startsWith("apps/docs/") ? file.slice("apps/docs/".length) : file;
};

/** The languages a code block may be in, and the Shiki grammar for each. */
const LANGUAGES = {
  ts: "typescript",
  tsx: "tsx",
  graphql: "graphql",
  json: "json",
  jsonc: "jsonc",
  css: "css",
  dockerfile: "dockerfile",
  yaml: "yaml",
} as const satisfies Record<string, string>;

const isLanguage = (lang: string): lang is keyof typeof LANGUAGES => Object.hasOwn(LANGUAGES, lang);

const fail = (message: string): never => {
  process.stderr.write(`scripts/content.ts: ${message}\n`);
  process.exit(1);
};

const read = (url: URL): string => readFileSync(url, "utf8");

const Nav = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({ title: Schema.String, pages: Schema.Array(Schema.String) }),
  ),
});
const nav = Schema.decodeSync(Schema.fromJsonString(Nav))(read(new URL("nav.json", contentDir)));

const theme = createCssVariablesTheme({
  name: "css-variables",
  variablePrefix: "--shiki-",
  fontStyle: true,
});
/**
 * Marks a docblock tag Gratos reads (`@gqlType`, `@gqlField`…, `@killsParentOnException`) with
 * the class doc-tag: the stylesheet gives it the highlighter, the site's signature.
 */
const DOC_TAG = /^@(?:gql\w+|killsParentOnException)$/;
const markDocTags: ShikiTransformer = {
  span(hast, _line, _col, _lineElement, token) {
    if (DOC_TAG.test(token.content.trim())) {
      this.addClassToHast(hast, "doc-tag");
    }
  },
};
const highlighter = await createHighlighter({
  themes: [theme],
  langs: [...new Set(Object.values(LANGUAGES))],
});

/** `code`, highlighted as `lang` (one of LANGUAGES). */
const highlight = (code: string, lang: string): string => {
  if (!isLanguage(lang)) {
    return fail(
      `no highlighting for the language ${lang}: use one of ${Object.keys(LANGUAGES).join(", ")}.`,
    );
  }
  return highlighter.codeToHtml(code, {
    lang: LANGUAGES[lang],
    theme: "css-variables",
    // No time limit: Shiki's default (500 ms a line) leaves the rest of a slow line unhighlighted,
    // and the first line it tokenizes is slow while its grammar warms up. On a busy runner that
    // changed the output, and `content:check` failed the release gate on an unchanged commit.
    tokenizeTimeLimit: 0,
    transformers: [markDocTags],
  });
};

const ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
]);

const escapeHtml = (text: string): string =>
  text.replaceAll(
    /[&<>"']/g,
    (char) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "#39" }[char] ?? ""};`,
  );

/** The text of inline tokens, without their markup. */
const plain = (tokens: ReadonlyArray<Token>): string =>
  tokens
    .map((token) => {
      if ("tokens" in token && Array.isArray(token.tokens)) {
        return plain(token.tokens);
      }
      return "text" in token && typeof token.text === "string" ? token.text : "";
    })
    .join("")
    .replaceAll(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES.get(entity) ?? entity);

interface Fence {
  readonly lang: string;
  readonly file: string;
  readonly code: string;
}

const isCode = (token: Token | undefined): token is Tokens.Code => token?.type === "code";

/** A code block's language and file (`ts file=<path>`); every block must name its file. */
const fenceOf = (token: Tokens.Code, where: string): Fence => {
  const match = /^(\w+) +file=(\S+)$/.exec(token.lang?.trim() ?? "");
  if (match?.[1] === undefined || match[2] === undefined) {
    return fail(
      `${where}: every code block names its language and the file it quotes (\`\`\`ts file=<path>), not \`${token.lang ?? ""}\`.`,
    );
  }
  if (!existsSync(new URL(match[2], repoRoot))) {
    return fail(`${where}: ${match[2]} does not exist.`);
  }
  return { lang: match[1], file: match[2], code: token.text };
};

/**
 * The copy button of a block or a sample. It does nothing until the page has hydrated: the app
 * handles its click (app/components/html.tsx), copying the code of the block, or of the sample's
 * selected tab.
 */
const COPY_BUTTON = `<button type="button" class="code-copy" data-copy="">Copy</button>`;

/** The docs schema, as the gratos CLI wrote it (the `content` task runs after codegen). */
const docsSchema = playgroundSchema(read(new URL("src/generated/schema.graphql", appRoot)));

/**
 * The playground's address for a GraphQL block that is an operation the playground runs against
 * the docs schema, as a link runs it (one operation, a request body within the limit:
 * playgroundLinkProblems); undefined for any other block.
 */
const playgroundHrefOf = (fence: Fence): string | undefined => {
  if (fence.lang !== "graphql" || playgroundLinkProblems(docsSchema, fence.code).length > 0) {
    return undefined;
  }
  // The playground's own URL for a query (app/routes/playground.tsx, playgroundHref).
  return `/playground?${new URLSearchParams({ query: fence.code }).toString()}`;
};

/** A block's "Open in playground" link, when it has one. */
const playgroundLink = (fence: Fence): string => {
  const href = playgroundHrefOf(fence);
  return href === undefined
    ? ""
    : `<a class="code-playground" href="${escapeHtml(href)}">Open in playground</a>`;
};

/**
 * A block of code, with the file it is from as its caption, a copy button, and, for an operation
 * the playground runs, a link that opens it there.
 */
const codeBlock = (fence: Fence): string =>
  `<figure class="code-block" data-file="${escapeHtml(fence.file)}"><figcaption><span class="code-file">${escapeHtml(shownFile(fence.file))}</span>${playgroundLink(fence)}${COPY_BUTTON}</figcaption>${highlight(fence.code, fence.lang)}</figure>`;

const SampleConfig = Schema.Struct({
  gratos: Schema.Struct({ strictSemanticNullability: Schema.optional(Schema.Boolean) }),
});

const samplesRoot = new URL(SAMPLES_DIR, repoRoot);

/** A sample's .ts files, directly in its directory (not `generated/`). */
const sampleSources = (name: string): Array<string> =>
  readdirSync(new URL(`${name}/`, samplesRoot)).filter((file) => file.endsWith(".ts"));

/** Runs one of scripts/sampleCode.ts's functions, failing the build with its message. */
const orFail = <A>(run: () => A): A => {
  try {
    return run();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
};

// The list of joined files (P8) and the samples must agree (scripts/sampleCode.ts), whether or
// not a page shows the sample.
orFail(() =>
  checkJoined(Object.fromEntries(sampleNames().map((name) => [name, sampleSources(name).length]))),
);

/**
 * The compile playground's address for a sample (docs/plan.html "A compile playground", P7 and
 * P8): its code (scripts/sampleCode.ts), whole, in P5's encoding, with "Semantically non-null"
 * when its config sets `strictSemanticNullability`, the one option of its config the page has.
 */
const compileHrefOf = (sample: SampleRow): string => {
  const dir = new URL(`${sample.id}/`, samplesRoot);
  const files = Object.fromEntries(
    sampleSources(sample.id).map((file) => [file, read(new URL(file, dir))]),
  );
  const captionFile = sample.file.slice(sample.file.lastIndexOf("/") + 1);
  const { gratos } = Schema.decodeSync(Schema.fromJsonString(SampleConfig))(
    read(new URL("tsconfig.json", dir)),
  );
  return codeHref(
    orFail(() => sampleCode(sample.id, captionFile, files)),
    gratos.strictSemanticNullability === true ? "semantic" : "nullable",
  );
};

/** A sample's "Try it" link, which opens its code in the compile playground. */
const compileLink = (sample: SampleRow): string =>
  `<a class="code-try" href="${escapeHtml(compileHrefOf(sample))}" aria-label="Try it in the compile playground">Try it</a>`;

/**
 * A code sample: the TypeScript, then the schema Gratos generates from it, as two tabs (the WAI-ARIA
 * tabs pattern; the app switches them, app/components/html.tsx). `n` numbers the page's samples,
 * so each tab's id is unique on its page.
 */
const sampleBlock = (sample: SampleRow, n: number): string => {
  const id = `sample-${n}`;
  const tab = (lang: string, label: string, file: string, selected: boolean) =>
    `<button type="button" role="tab" class="code-tab" id="${id}-${lang}" aria-controls="${id}-${lang}-panel" aria-selected="${String(selected)}" tabindex="${selected ? "0" : "-1"}" data-file="${escapeHtml(shownFile(file))}">${label}</button>`;
  const panel = (lang: string, html: string, selected: boolean) =>
    `<div role="tabpanel" class="code-panel" id="${id}-${lang}-panel" aria-labelledby="${id}-${lang}" data-lang="${lang}"${selected ? "" : " hidden"}>${html}</div>`;
  return [
    `<figure class="code-sample" data-sample="${escapeHtml(sample.id)}">`,
    `<figcaption class="code-tabs">`,
    `<span role="tablist" aria-label="${escapeHtml(sample.id)}: the TypeScript and the schema">`,
    tab("ts", "TypeScript", sample.file, true),
    tab("graphql", "Schema", sample.sdlFile, false),
    `</span>`,
    `<span class="code-file">${escapeHtml(shownFile(sample.file))}</span>`,
    // Copy, then Try it: on a phone Copy ends the first row and Try it the second, so focus
    // follows the rows.
    COPY_BUTTON,
    compileLink(sample),
    `</figcaption>`,
    panel("ts", sample.typescriptHtml, true),
    panel("graphql", sample.sdlHtml, false),
    `</figure>`,
  ].join("");
};

/** The callouts a page's blockquotes start with (`> **TIP:**`), and how each is labelled. */
const CALLOUTS = {
  NOTE: { kind: "note", label: "Note" },
  INFO: { kind: "info", label: "Info" },
  TIP: { kind: "tip", label: "Tip" },
  CAUTION: { kind: "caution", label: "Caution" },
  WARNING: { kind: "caution", label: "Warning" },
  DANGER: { kind: "danger", label: "Danger" },
} as const;

const isCallout = (word: string): word is keyof typeof CALLOUTS => Object.hasOwn(CALLOUTS, word);

/** Each kind's icon: 20 by 20, drawn with the current colour. */
const CALLOUT_ICONS: Record<(typeof CALLOUTS)[keyof typeof CALLOUTS]["kind"], string> = {
  note: `<path d="M5.75 2.75h6.5l3 3v11.5H5.75Z"/><path d="M8.25 9h4.5M8.25 12h4.5M8.25 15h2.5"/>`,
  info: `<circle cx="10" cy="10" r="7.25"/><path d="M10 9v4.5M10 6.5v.01"/>`,
  tip: `<path d="M7.5 15.5h5M8.25 18h3.5M10 2.5a5.25 5.25 0 0 0-3 9.56V13.5h6v-1.44A5.25 5.25 0 0 0 10 2.5Z"/>`,
  caution: `<path d="M10 3 2.75 16h14.5L10 3Z"/><path d="M10 8.5v3.5M10 14v.01"/>`,
  danger: `<path d="M7 2.75h6L17.25 7v6L13 17.25H7L2.75 13V7L7 2.75Z"/><path d="M10 6.5v4.5M10 13.5v.01"/>`,
};

/**
 * A blockquote that starts with `**TIP:**` (or NOTE, INFO, CAUTION, WARNING, DANGER) as a
 * callout, labelled and with its icon; any other blockquote as it is.
 */
const calloutOf = (body: string): string => {
  const match = /^<p><strong>([A-Z]+):<\/strong>\s*/.exec(body);
  const word = match?.[1];
  if (match === null || word === undefined || !isCallout(word)) {
    return `<blockquote>\n${body}</blockquote>\n`;
  }
  const { kind, label } = CALLOUTS[word];
  const rest = `<p>${body.slice(match[0].length)}`.replace(/^<p><\/p>\n?/, "");
  const icon = `<svg class="callout-icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${CALLOUT_ICONS[kind]}</svg>`;
  return `<div class="callout callout-${kind}" role="note"><p class="callout-label">${icon}${label}</p>${rest}</div>\n`;
};

/** The sample a TypeScript block and the schema block after it form, if they form one. */
const sampleOf = (ts: Fence, sdl: Fence | undefined): SampleRow | undefined => {
  if (ts.lang !== "ts" || !ts.file.startsWith(SAMPLES_DIR) || sdl?.lang !== "graphql") {
    return undefined;
  }
  const name = ts.file.slice(SAMPLES_DIR.length).split("/")[0] ?? "";
  if (sdl.file !== `${SAMPLES_DIR}${name}/generated/schema.graphql`) {
    return undefined;
  }
  return {
    id: name,
    file: ts.file,
    typescript: ts.code,
    typescriptHtml: highlight(ts.code, "ts"),
    sdlFile: sdl.file,
    sdl: sdl.code,
    sdlHtml: highlight(sdl.code, "graphql"),
  };
};

interface Parsed {
  readonly title: string;
  readonly description: string;
  readonly html: string;
  readonly headings: ReadonlyArray<HeadingRow>;
  readonly samples: ReadonlyArray<SampleRow>;
}

/** One page's markdown, rendered. */
const renderPage = (slug: string, markdown: string): Parsed => {
  const where = `content/${slug}.md`;
  const headings: Array<HeadingRow> = [];
  const samples: Array<SampleRow> = [];
  const used = new Set<string>();
  let title: string | undefined;
  let description: string | undefined;
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading(token) {
        const text = plain(token.tokens);
        if (token.depth === 1) {
          if (title !== undefined) {
            return fail(`${where}: one h1 only (the title).`);
          }
          title = text;
          return "";
        }
        if (token.depth > 3) {
          return fail(`${where}: "${text}" is an h${token.depth}; pages use h2 and h3 only.`);
        }
        const anchor = anchorOf(text, used);
        headings.push({ depth: token.depth, text, anchor });
        const inline = this.parser.parseInline(token.tokens);
        return `<h${token.depth} id="${anchor}"><a class="anchor" href="#${anchor}">${inline}</a></h${token.depth}>\n`;
      },
      code(token) {
        return codeBlock(fenceOf(token, where));
      },
      paragraph(token) {
        description ??= plain(token.tokens).replaceAll(/\s+/g, " ").trim();
        return `<p>${this.parser.parseInline(token.tokens)}</p>\n`;
      },
      blockquote(token) {
        return calloutOf(this.parser.parse(token.tokens));
      },
      table(token) {
        const columns = token.header.map((cell) => plain(cell.tokens)).join(", ");
        return `<div class="table-scroll" tabindex="0" role="region" aria-label="${escapeHtml(`Table: ${columns}`)}">${Renderer.prototype.table.call(this, token)}</div>\n`;
      },
    },
  });
  const tokens = marked.lexer(markdown);
  // A sample's two blocks, next to each other at the top level, become one html token.
  const merged: Array<Token> = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      continue;
    }
    if (isCode(token)) {
      let next = index + 1;
      while (tokens[next]?.type === "space") {
        next += 1;
      }
      const after = tokens[next];
      const sample = isCode(after)
        ? sampleOf(fenceOf(token, where), fenceOf(after, where))
        : undefined;
      if (sample !== undefined) {
        samples.push(sample);
        const html = sampleBlock(sample, samples.length);
        merged.push({ type: "html", raw: html, text: html, block: true, pre: false });
        index = next;
        continue;
      }
    }
    merged.push(token);
  }
  const html = marked.parser(merged);
  if (title === undefined) {
    return fail(`${where}: no h1 (the page's title).`);
  }
  return { title, description: description ?? "", html, headings, samples };
};

/** The words of a page that rank its related pages. */
const STOP = new Set(["with", "from", "that", "this", "your", "what", "when", "which", "every"]);
const termsOf = (parsed: Parsed): ReadonlySet<string> =>
  new Set(
    [parsed.title, parsed.description, ...parsed.headings.map((heading) => heading.text)]
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9@]+/)
      .filter((word) => word.length >= 4 && !STOP.has(word)),
  );

// The pages, in navigation order.
const sections: Array<SectionRow> = nav.sections.map((section) => ({
  slug: slugify(section.title),
  title: section.title,
  pages: section.pages,
}));
const order = sections.flatMap((section) => section.pages.map((slug) => ({ slug, section })));
if (new Set(order.map((entry) => entry.slug)).size !== order.length) {
  fail("content/nav.json lists a page twice.");
}
const parsed = new Map(
  order.map(({ slug }) => [slug, renderPage(slug, read(new URL(`${slug}.md`, contentDir)))]),
);
const terms = new Map([...parsed].map(([slug, page]) => [slug, termsOf(page)]));

const samples = new Map<string, SampleRow>();
const pages: Array<PageRow> = order.map(({ slug, section }, index) => {
  const page = parsed.get(slug);
  if (page === undefined) {
    return fail(`content/${slug}.md was not rendered.`);
  }
  for (const sample of page.samples) {
    const seen = samples.get(sample.id);
    if (seen !== undefined && JSON.stringify(seen) !== JSON.stringify(sample)) {
      fail(`the sample ${sample.id} is shown twice, with different code.`);
    }
    samples.set(sample.id, sample);
  }
  const own = terms.get(slug) ?? new Set<string>();
  const related = order
    .flatMap((other, position) => {
      if (other.slug === slug) {
        return [];
      }
      const shared = [...(terms.get(other.slug) ?? [])].filter((word) => own.has(word)).length;
      const sameSection = other.section === section;
      return shared > 0 || sameSection ? [{ slug: other.slug, shared, sameSection, position }] : [];
    })
    .toSorted(
      (a, b) =>
        b.shared - a.shared ||
        Number(b.sameSection) - Number(a.sameSection) ||
        a.position - b.position,
    )
    .map((other) => other.slug);
  return {
    slug,
    title: page.title,
    description: page.description,
    section: section.slug,
    html: page.html,
    headings: page.headings,
    samples: page.samples.map((sample) => sample.id),
    related,
    previous: order[index - 1]?.slug ?? null,
    next: order[index + 1]?.slug ?? null,
  };
});

/** -1, 0 or 1 as version `a` is older than, the same as, or newer than `b` (x.y.z). */
const versionParts = (version: string): Array<number> => version.split(/[.-]/).map(Number);

const compareVersions = (a: string, b: string): number => {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let index = 0; index < Math.max(x.length, y.length); index += 1) {
    const difference = (x[index] ?? 0) - (y[index] ?? 0);
    if (difference !== 0) {
      return Math.sign(difference);
    }
  }
  return 0;
};

/**
 * The credit Changesets opens an entry with: `[#26](<pull>) [\`f8df936\`](<commit>) Thanks
 * [@sync](<user>)! - `, each part optional but the dash.
 */
const CREDIT =
  /^- (?:\[#(\d+)\]\((\S+?)\) )?(?:\[`([0-9a-f]+)`\]\((\S+?)\) )?(?:Thanks [^!\n]*! )?- /;

/** A release's "Minor Changes" or "Patch Changes": its version says as much. */
const BUMP = /^### (?:Major|Minor|Patch) Changes$/;

/**
 * A release's entries starting with what changed: the headings that name the bump go, each entry's
 * credit is dropped, and its pull request's link (its commit's, when it has none) moves to a muted
 * line at the end of the entry (class changelog-meta).
 * An entry is a top-level item (`- ` at the start of a line), up to the next line that starts
 * at the margin.
 */
const withoutCredits = (body: string): string => {
  const lines = body.split("\n");
  const out: Array<string> = [];
  let meta: string | undefined;
  const close = () => {
    if (meta === undefined) {
      return;
    }
    // The entry's trailing blank lines stay after its meta line.
    const blanks: Array<string> = [];
    while (out.at(-1) === "") {
      blanks.push(out.pop() ?? "");
    }
    out.push("", `  ${meta}`, ...blanks);
    meta = undefined;
  };
  for (const line of lines) {
    if (/^\S/.test(line)) {
      close();
    }
    if (BUMP.test(line)) {
      continue;
    }
    const credit = CREDIT.exec(line);
    if (credit === null) {
      out.push(line);
      continue;
    }
    const [, pull, pullHref, commit, commitHref] = credit;
    const link =
      pull !== undefined
        ? `<a href="${escapeHtml(pullHref ?? "")}">#${pull}</a>`
        : commit !== undefined
          ? `<a href="${escapeHtml(commitHref ?? "")}"><code>${commit}</code></a>`
          : undefined;
    meta = link === undefined ? undefined : `<p class="changelog-meta">${link}</p>`;
    out.push(`- ${line.slice(credit[0].length)}`);
  }
  close();
  return out.join("\n");
};

/** The releases in a package's CHANGELOG.md: each `## <version>` section, rendered. */
const releasesOf = (name: string): Array<ChangelogRow> => {
  const text = read(new URL(`packages/${name}/CHANGELOG.md`, repoRoot));
  const marked = new Marked({
    gfm: true,
    renderer: {
      code(token) {
        const lang = /^\w+/.exec(token.lang ?? "")?.[0];
        return lang !== undefined && isLanguage(lang)
          ? highlight(token.text, lang)
          : `<pre><code>${escapeHtml(token.text)}</code></pre>`;
      },
    },
  });
  const headings = [...text.matchAll(/^## (\S+)\s*$/gm)];
  return headings.map((heading, index) => {
    const start = (heading.index ?? 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? text.length;
    const body = withoutCredits(text.slice(start, end).trim());
    return {
      package: name,
      version: heading[1] ?? "",
      html: marked.parse(body, { async: false }),
    };
  });
};

const PACKAGE_ORDER = new Map<string, number>(PACKAGES.map((name, position) => [name, position]));

const changelog = PACKAGES.flatMap((name) => releasesOf(name)).toSorted(
  (a, b) =>
    compareVersions(b.version, a.version) ||
    (PACKAGE_ORDER.get(a.package) ?? 0) - (PACKAGE_ORDER.get(b.package) ?? 0),
);

const index = Schema.decodeSync(ContentIndex)({
  pages,
  sections,
  samples: [...samples.values()],
  changelog,
});
const expected = `${JSON.stringify(index, null, 2)}\n`;
const current = existsSync(target) ? read(target) : undefined;
if (process.argv.includes("--check")) {
  if (current !== expected) {
    fail(
      `${target.pathname} is out of date: run \`pnpm codegen\`.\n${describeDifference(expected, current)}`,
    );
  }
} else if (current !== expected) {
  writeFileSync(target, expected);
  process.stdout.write(`Wrote ${target.pathname}.\n`);
}
highlighter.dispose();
