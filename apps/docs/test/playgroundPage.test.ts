// The playground page without JavaScript (docs/plan.html D7): /playground renders through the
// production server build with its editor in the HTML, holding the URL's query and variables (or
// the default query), Run disabled until the page hydrates, and a note that running needs
// JavaScript. The header and the sidebar link to it.
import { Window } from "happy-dom";
import type { Document } from "happy-dom";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_QUERY, playgroundHref } from "../app/routes/playground.tsx";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

/** The value of the textarea `selector` finds (undefined when there is none). */
const fieldValue = (document: Document, selector: string): string | undefined => {
  const field = document.querySelector(selector);
  return field !== null && "value" in field && typeof field.value === "string"
    ? field.value
    : undefined;
};

/** The document at `path`, parsed. */
const documentAt = async (path: string) => {
  const response = await fetch(`${served.origin}${path}`);
  expect(response.status).toBe(200);
  const window = new Window({ url: `${served.origin}${path}` });
  window.document.write(await response.text());
  return window.document;
};

describe("/playground without JavaScript", () => {
  it("renders the editor with the default query, Run disabled, and says running needs JavaScript", async () => {
    const document = await documentAt("/playground");
    expect(document.title).toBe("Playground · Gratos");
    expect(document.querySelector("h1")?.textContent).toBe("Query this site");
    expect(fieldValue(document, "textarea#playground-query")).toBe(DEFAULT_QUERY);
    expect(document.querySelector("label[for=playground-query]")?.textContent).toBe("Query");
    expect(fieldValue(document, "textarea#playground-variables")).toBe("");
    expect(document.querySelector("[data-testid=playground-run]")?.hasAttribute("disabled")).toBe(
      true,
    );
    expect(document.querySelector("noscript")?.innerHTML).toContain(
      "Running a query needs JavaScript.",
    );
    expect(document.querySelector("[data-testid=playground-status]")?.textContent).toBe(
      "Run a query to see each payload as the server sends it.",
    );
    // The limits, as the server keeps them.
    expect(
      [...document.querySelectorAll(".playground-limits li")].map((item) => item.textContent),
    ).toEqual([
      "queries only",
      "50 items per list",
      "5 s per request",
      "8 operations at once",
      "8 levels deep",
      "aliases of 32 characters",
      "cost 1,000 at most",
      "1,000 tokens",
      "32 KiB per request",
      "1 MiB per answer",
    ]);
  });

  it("opens the query and the variables of its URL", async () => {
    const query = "query One($slug: String!) {\n  page(slug: $slug) {\n    title\n  }\n}\n";
    const variables = '{ "slug": "relay" }';
    const document = await documentAt(playgroundHref(query, variables));
    expect(fieldValue(document, "#playground-query")).toBe(query);
    expect(fieldValue(document, "#playground-variables")).toBe(variables);
  });

  it("is linked from the header and the sidebar (the drawer: e2e/playground.spec.ts)", async () => {
    const document = await documentAt("/docs/relay");
    expect(document.querySelector('.site-nav a[href="/playground"]')?.textContent).toBe(
      "Playground",
    );
    expect(document.querySelector('.docs-sidebar a[href="/playground"]')?.textContent).toBe(
      "Playground",
    );
    const playground = await documentAt("/playground");
    expect(playground.querySelector('.site-nav a[href="/playground"]')?.className).toContain(
      "active",
    );
  });
});
