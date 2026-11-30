// Refetching any node through node(id:) returns the same record (docs/plan.html D3, "Done
// when"): a test over every id in the content index. One query reaches every record by its
// natural path (the pages and their headings, samples and section; the navigation;
// the changelog); the ids it finds must be exactly the index's, and node(id:) on each must
// return the same fields. The test's queries are served as trusted documents of its own, beside
// the app's persisted ones (the server runs trusted documents only).
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { persistedDocuments } from "../src/host/persisted.ts";
import { headingKey } from "../src/schema/Heading.ts";
import { toGlobalId } from "../src/schema/Node.ts";
import { entryKey, readIndex } from "../src/services/Content.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const FRAGMENTS = `
  fragment P on Page { __typename id slug title description html }
  fragment H on Heading { __typename id depth text anchor }
  fragment S on CodeSample { __typename id file typescript typescriptHtml sdlFile sdl sdlHtml }
  fragment N on NavSection { __typename id slug title }
  fragment C on ChangelogEntry { __typename id package version html }
`;

// Every page through its section: a connection holds at most 50 items, and the site has more
// pages than that, but no section does.
const ALL = `query All {
  navigation { ...N pages { edges { node {
    ...P
    headings { ...H }
    samples { ...S }
    section { ...N }
  } } } }
  changelog { edges { node { ...C } } }
}
${FRAGMENTS}`;

const ONE = `query One($id: ID!) { node(id: $id) { ...P ...H ...S ...N ...C } }
${FRAGMENTS}`;

let served: Served;

beforeAll(async () => {
  served = await serve({
    documents: { ...persistedDocuments(), "test:all": ALL, "test:one": ONE },
  });
});

afterAll(async () => {
  await served.close();
});

type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

const isObject = (value: Json): value is { readonly [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const run = async (documentId: string, variables: Record<string, string> = {}) => {
  const response = await fetch(`${served.origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ documentId, variables }),
  });
  expect(response.status).toBe(200);
  const body: Json = await response.json();
  if (!isObject(body) || body["errors"] !== undefined) {
    throw new Error(`${documentId} failed: ${JSON.stringify(body)}`);
  }
  return body["data"] ?? null;
};

/** Every record with a global id in `value`, by id: its scalar fields only. */
const recordsIn = (value: Json, into = new Map<string, Record<string, Json>>()) => {
  if (Array.isArray(value)) {
    for (const item of value) {
      recordsIn(item, into);
    }
  } else if (isObject(value)) {
    const id = value["id"];
    if (typeof id === "string" && typeof value["__typename"] === "string") {
      into.set(
        id,
        Object.fromEntries(
          Object.entries(value).filter(([, field]) => field === null || typeof field !== "object"),
        ),
      );
    }
    for (const field of Object.values(value)) {
      recordsIn(field, into);
    }
  }
  return into;
};

describe("node(id:)", () => {
  it("refetches every record of the index as the record its natural path reaches", async () => {
    const index = readIndex();
    const expected = [
      ...index.pages.map((page) => toGlobalId("Page", page.slug)),
      ...index.pages.flatMap((page) =>
        page.headings.map((heading) =>
          toGlobalId("Heading", headingKey(page.slug, heading.anchor)),
        ),
      ),
      ...index.sections.map((section) => toGlobalId("NavSection", section.slug)),
      ...index.samples.map((sample) => toGlobalId("CodeSample", sample.id)),
      ...index.changelog.map((entry) => toGlobalId("ChangelogEntry", entryKey(entry))),
    ];
    const records = recordsIn(await run("test:all"));
    expect([...records.keys()].toSorted()).toEqual(expected.toSorted());
    for (const [id, record] of records) {
      const data = await run("test:one", { id });
      expect(isObject(data) ? data["node"] : undefined, id).toEqual(record);
    }
  });

  it("answers NOT_FOUND for an id that names no record", async () => {
    const response = await fetch(`${served.origin}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        documentId: "test:one",
        variables: { id: toGlobalId("Page", "no-such-page") },
      }),
    });
    expect(await response.text()).toContain("NOT_FOUND");
  });
});
