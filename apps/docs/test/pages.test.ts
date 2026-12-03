// Every page in the sidebar renders through SSR (docs/plan.html D3, "Done when"), through the
// production server build: the home page, every docs page the sidebar lists, and the changelog.
// Each one's HTML is complete (no Suspense fallback is left in it), and the test follows every
// same-origin link of every page, resolved against the page's URL (relative ones too): each target
// renders, and each #anchor is an element id there.
// Every page's footer credits Grats and links to /license, which quotes Grats' MIT notice word for
// word (packages/gratos/LICENSE).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getSchema } from "../src/generated/schema.ts";
import { readIndex } from "../src/services/Content.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

const ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#x27;", "'"],
  ["&#39;", "'"],
]);

const decode = (text: string): string =>
  text.replaceAll(/&(?:amp|lt|gt|quot|#x27|#39);/g, (entity) => ENTITIES.get(entity) ?? entity);

/** Each path's response, fetched once. */
const documents = new Map<string, Promise<{ status: number; html: string }>>();
const documentOf = (path: string) => {
  let pending = documents.get(path);
  if (pending === undefined) {
    pending = fetch(`${served.origin}${path}`).then(async (response) => ({
      status: response.status,
      html: await response.text(),
    }));
    documents.set(path, pending);
  }
  return pending;
};

/** The href of every link (`<a>`) of a document. */
const linksOf = (html: string): Array<string> =>
  [...html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/g)].map((match) => decode(match[1] ?? ""));

/** The ids of a document's elements. */
const idsOf = (html: string): Set<string> =>
  new Set([...html.matchAll(/\bid="([^"]*)"/g)].map((match) => decode(match[1] ?? "")));

const index = readIndex();
const docsPaths = index.pages.map((page) => `/docs/${page.slug}`);
const SITE = ["/", ...docsPaths, "/changelog", "/license", "/playground", "/compile"];

describe("every page in the sidebar", () => {
  it("is every page of the index, then the changelog and the two playgrounds", async () => {
    const { html } = await documentOf(docsPaths[0] ?? "/");
    const sidebar = /<nav class="sidebar"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    expect(linksOf(sidebar)).toEqual([
      ...index.sections.flatMap((section) => section.pages.map((slug) => `/docs/${slug}`)),
      "/changelog",
      "/playground",
      "/compile",
    ]);
  });

  it("describes the next page by its first sentence, never cut mid-sentence", async () => {
    // CLI's first paragraph has two sentences: the card shows the first, whole.
    const { html } = await documentOf("/docs/getting-started");
    const next = /<a[^>]*class="pager-card pager-next"[^>]*>([\s\S]*?)<\/a>/.exec(html)?.[1];
    const description = /<span class="pager-description">([\s\S]*?)<\/span>/.exec(next ?? "")?.[1];
    expect(decode(description ?? "")).toBe(
      "Gratos' interface is a command-line tool, gratos, that extracts your project's GraphQL schema.",
    );
  });

  it("shows no description for a next page whose first sentence only introduces a list", async () => {
    // Types opens with "To define a GraphQL type, put a @gqlType docblock directly before a:".
    const { html } = await documentOf("/docs/docblock-tags");
    const next = /<a[^>]*class="pager-card pager-next"[^>]*>([\s\S]*?)<\/a>/.exec(html)?.[1] ?? "";
    expect(next).toContain("Types");
    expect(next).not.toContain("pager-description");
  });

  it("labels a group's first page \"Overview\" when it has the group's title", async () => {
    const { html } = await documentOf("/docs/docblock-tags");
    const sidebar = /<nav class="sidebar"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    const labels = new Map(
      [...sidebar.matchAll(/<a\b[^>]*?\bhref="\/docs\/([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(
        (match) => [match[1] ?? "", decode(match[2] ?? "")],
      ),
    );
    const echoing = index.sections.filter((section) => {
      const first = index.pages.find((page) => page.slug === section.pages[0]);
      return first?.title === section.title;
    });
    // Getting started and Docblock tags, at least.
    expect(echoing.length).toBeGreaterThanOrEqual(2);
    for (const section of echoing) {
      expect(labels.get(section.pages[0] ?? "")).toBe("Overview");
    }
    // The page keeps its own title.
    expect(/<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1]).toBe("Docblock tags");
    // Any other page keeps its title in the sidebar.
    expect(labels.get("types")).toBe("Types");
  });

  it.each(SITE)("%s renders through SSR, completely", async (path) => {
    const { status, html } = await documentOf(path);
    expect(status).toBe(200);
    // A title with text, perhaps marked up (the home page's has a <mark>).
    const title = /<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? "";
    expect(title.replaceAll(/<[^>]*>/g, "").trim()).not.toBe("");
    // Every deferred and streamed part is in: no Suspense fallback was left in the HTML.
    expect(html).not.toContain("-pending");
    if (path.startsWith("/docs/")) {
      expect(html).toContain('data-testid="related"');
    }
  });

  it("links only to pages that render, and to anchors they have", async () => {
    const broken: Array<string> = [];
    for (const path of SITE) {
      const { html } = await documentOf(path);
      for (const href of linksOf(html)) {
        // Resolved against the page, as the browser does: `./effect#return-types` from
        // /docs/relay is /docs/effect#return-types. Every same-origin link is checked.
        const url = new URL(href, `${served.origin}${path}`);
        if (url.origin !== served.origin) {
          continue;
        }
        const target = `${url.pathname}${url.search}`;
        // The compile playground's `#code=…` (a sample's "Try it") is code the page reads, not an
        // anchor: test/compiler.test.ts compiles each one.
        const code = url.pathname === "/compile" && url.hash.startsWith("#code=");
        const anchor = code ? "" : decodeURIComponent(url.hash.slice(1));
        const linked = await documentOf(target);
        if (linked.status !== 200) {
          broken.push(`${path} → ${href} (${linked.status})`);
        } else if (anchor !== "" && !idsOf(linked.html).has(anchor)) {
          broken.push(`${path} → ${href} (no #${anchor})`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it("answers a 404 for a docs page that does not exist", async () => {
    const response = await fetch(`${served.origin}/docs/no-such-page`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("Not found");
  });

  it("answers a 500, not a 404, when the page lookup fails", async () => {
    // The generated schema with Query.page failing: its null comes with an error.
    const schema = getSchema();
    const page = schema.getQueryType()?.getFields()["page"];
    if (page === undefined) {
      throw new Error("Query.page is missing");
    }
    page.resolve = () => {
      throw new Error("the index is unreadable");
    };
    const failing = await serve({ schema });
    try {
      const response = await fetch(`${failing.origin}/docs/relay`);
      expect(response.status).toBe(500);
    } finally {
      await failing.close();
    }
  });

  it("credits Grats in every footer, linking to /license, which quotes the MIT notice word for word", async () => {
    for (const path of SITE) {
      const { html } = await documentOf(path);
      const footer = /<footer class="site-footer"[^>]*>([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? "";
      // The credit: Grats, linked, and its author; then the license, linked.
      expect(
        footer
          .replaceAll(/<[^>]*>/g, "")
          .replaceAll(/\s+/g, " ")
          .trim(),
        path,
      ).toBe("Based on Grats by Jordan Eldredge · MIT License");
      expect(footer, path).toMatch(
        /<a href="https:\/\/github\.com\/captbaritone\/grats"[^>]*>Grats<\/a>/,
      );
      expect(footer, path).toMatch(/<a href="\/license"[^>]*>MIT License<\/a>/);
    }
    const license = readFileSync(join(repoRoot, "packages/gratos/LICENSE"), "utf8");
    const { html } = await documentOf("/license");
    const quoted = /<pre class="license"[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1];
    expect(decode(quoted ?? "")).toBe(license);
  });
});
