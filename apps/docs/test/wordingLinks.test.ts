// The compiler's messages link to pages of this site (packages/gratos/src/compiler/wording.ts,
// docs/plan.html "Gratos names"): each link names a page that exists, and, when it has a fragment,
// a heading anchor on that page. Here, not in packages/gratos, so a renamed page or heading
// re-runs it (this package's test inputs include the content).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { GRATOS_WORDING } from "../../../packages/gratos/src/compiler/wording.ts";

const Content = Schema.Struct({
  pages: Schema.Array(Schema.Struct({ slug: Schema.String, html: Schema.String })),
});
const content = Schema.decodeUnknownSync(Content)(
  JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "src", "generated", "content.json"), "utf8"),
  ),
);

const links = Object.entries(GRATOS_WORDING.docs);

describe("the compiler's doc links", () => {
  it.each(links)("%s names a page of the site, and its heading", (_name, link) => {
    const url = new URL(link);
    expect(url.origin).toBe("https://gratos.dev");
    const slug = /^\/docs\/([\w-]+)$/.exec(url.pathname)?.[1];
    const page = content.pages.find((candidate) => candidate.slug === slug);
    expect(page, `no page for ${link}`).toBeDefined();
    if (url.hash !== "") {
      expect(page?.html).toContain(`id="${url.hash.slice(1)}"`);
    }
  });
});
