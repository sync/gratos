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
//   sample, shown side by side and indexed as a CodeSample.
// - Related pages are ranked by the words their titles, descriptions and headings share.
//
// `--check` writes nothing, and fails when the committed index is not what this would write.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { Schema } from "effect";
import { parse, print } from "graphql";
import type { DefinitionNode } from "graphql";
import { Marked } from "marked";
import type { Token, Tokens } from "marked";
import { createCssVariablesTheme, createHighlighter } from "shiki";

import { ContentIndex } from "../src/services/Content.ts";
import type {
  ChangelogRow,
  HeadingRow,
  PageRow,
  SampleRow,
  SectionRow,
} from "../src/services/Content.ts";

const appRoot = new URL("../", import.meta.url);
const repoRoot = new URL("../../", appRoot);
const contentDir = new URL("content/", appRoot);
const target = new URL("src/generated/content.json", appRoot);

/** The packages whose CHANGELOG.md the changelog reads, in the order an entry lists them. */
const PACKAGES = ["gratos", "gratos-server"] as const;

/** The file of the resolver behind every page (Query.page), and the schema types it defines. */
const RESOLVER = {
  id: "resolver:Query.page",
  file: "apps/docs/src/schema/Page.ts",
  sdlFile: "apps/docs/src/generated/schema.graphql",
  types: ["Page"],
  queryFields: ["page", "pages"],
} as const;

const SAMPLES_DIR = "apps/docs/content/samples/";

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
const nav = Schema.decodeUnknownSync(Schema.fromJsonString(Nav))(
  read(new URL("nav.json", contentDir)),
);

const theme = createCssVariablesTheme({
  name: "css-variables",
  variablePrefix: "--shiki-",
  fontStyle: true,
});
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
  return highlighter.codeToHtml(code, { lang: LANGUAGES[lang], theme: "css-variables" });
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

/** A heading's anchor: its text, lowercased, with runs of other characters as one dash. */
export const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");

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

/** A block of code, with the file it is from as its caption. */
const codeBlock = (fence: Fence): string =>
  `<figure class="code-block" data-file="${escapeHtml(fence.file)}"><figcaption>${escapeHtml(fence.file)}</figcaption>${highlight(fence.code, fence.lang)}</figure>`;

/** A code sample: the TypeScript and the schema Gratos generates from it, side by side. */
const sampleBlock = (sample: SampleRow): string =>
  [
    `<figure class="code-sample" data-sample="${escapeHtml(sample.id)}">`,
    `<div class="code-sample-pane" data-lang="ts"><figcaption>${escapeHtml(sample.file)}</figcaption>${sample.typescriptHtml}</div>`,
    `<div class="code-sample-pane" data-lang="graphql"><figcaption>${escapeHtml(sample.sdlFile)}</figcaption>${sample.sdlHtml}</div>`,
    `</figure>`,
  ].join("");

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
  const anchors = new Map<string, number>();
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
        const base = slugify(text);
        const seen = anchors.get(base) ?? 0;
        anchors.set(base, seen + 1);
        const anchor = seen === 0 ? base : `${base}-${seen}`;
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
        const html = sampleBlock(sample);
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

// The resolver behind every page: its file, and the part of the generated schema it defines.
const schemaText = read(new URL(RESOLVER.sdlFile, repoRoot));
const resolverSdl = parse(schemaText)
  .definitions.flatMap((definition): Array<DefinitionNode> => {
    if (definition.kind !== "ObjectTypeDefinition") {
      return [];
    }
    if (definition.name.value === "Query") {
      const fields = (definition.fields ?? []).filter((field) =>
        RESOLVER.queryFields.some((name) => name === field.name.value),
      );
      return [{ ...definition, description: undefined, fields }];
    }
    return RESOLVER.types.some((name) => name === definition.name.value) ? [definition] : [];
  })
  .map((definition) => print(definition))
  .join("\n\n");
const resolverSource = read(new URL(RESOLVER.file, repoRoot));
samples.set(RESOLVER.id, {
  id: RESOLVER.id,
  file: RESOLVER.file,
  typescript: resolverSource,
  typescriptHtml: highlight(resolverSource, "ts"),
  sdlFile: RESOLVER.sdlFile,
  sdl: resolverSdl,
  sdlHtml: highlight(resolverSdl, "graphql"),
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
    const body = text.slice(start, end).trim();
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

const index = Schema.decodeUnknownSync(ContentIndex)({
  pages,
  sections,
  samples: [...samples.values()],
  changelog,
  resolver: RESOLVER.id,
});
const expected = `${JSON.stringify(index, null, 2)}\n`;
const current = existsSync(target) ? read(target) : undefined;
if (process.argv.includes("--check")) {
  if (current !== expected) {
    fail(`${target.pathname} is out of date: run \`pnpm codegen\`.`);
  }
} else if (current !== expected) {
  writeFileSync(target, expected);
  process.stdout.write(`Wrote ${target.pathname}.\n`);
}
highlighter.dispose();
