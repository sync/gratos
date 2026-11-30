// A failed search is a server error, not "no matches" (docs/plan.html D6): when Query.search
// fails, its null comes with an error, and both of /search's loaders answer a 500 (as a page's
// do) instead of rendering "No page matches." The server loader is checked through the served
// document; the clientLoader is the route's own, over a browser environment on the same server.
import type { ClientLoaderFunctionArgs } from "react-router";
import type { Environment } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createBrowserEnvironment } from "../app/relay/environment.ts";
import { getSchema } from "../src/generated/schema.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let environment: Environment | undefined;

// The route's clientLoader loads over clientEnvironment(), "/graphql" in the browser: here, the
// failing server's.
vi.mock("../app/relay/environment.ts", async (importOriginal) => {
  const original = await importOriginal<object>();
  return {
    ...original,
    clientEnvironment: () => {
      if (environment === undefined) {
        throw new Error("no environment yet");
      }
      return environment;
    },
  };
});

const { clientLoader } = await import("../app/routes/search.tsx");

let failing: Served;
let healthy: Served;

beforeAll(async () => {
  // The generated schema with Query.search failing: its null comes with an error.
  const schema = getSchema();
  const search = schema.getQueryType()?.getFields()["search"];
  if (search === undefined) {
    throw new Error("Query.search is missing");
  }
  search.resolve = () => {
    throw new Error("the index is unreadable");
  };
  failing = await serve({ schema });
  healthy = await serve();
});

afterAll(async () => {
  await failing.close();
  await healthy.close();
});

/** The clientLoader's outcome for /search?q=`query` over `served`: its result, or what it threw. */
const loadOver = async (served: Served, query: string) => {
  environment = createBrowserEnvironment({ url: `${served.origin}/graphql` });
  const request = new Request(`${served.origin}/search?q=${encodeURIComponent(query)}`);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the loader reads `request` only.
  const args = { request, params: {} } as ClientLoaderFunctionArgs;
  try {
    return { loaded: await clientLoader(args) };
  } catch (error) {
    return { thrown: error };
  }
};

describe("a failed search", () => {
  it("answers a 500 from the server loader, not a page that says no page matches", async () => {
    const response = await fetch(`${failing.origin}/search?q=relay`);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("No page matches");
  });

  it("answers a 500 from the clientLoader", async () => {
    const { thrown } = await loadOver(failing, "relay");
    expect(thrown).toMatchObject({ init: { status: 500 } });
  });

  it("still renders a search with no matches: an empty list is not a failure", async () => {
    const response = await fetch(`${healthy.origin}/search?q=${encodeURIComponent("zzqqxx")}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("No page matches.");
    const { loaded, thrown } = await loadOver(healthy, "zzqqxx");
    expect(thrown).toBeUndefined();
    expect(loaded).toBeDefined();
    if (loaded !== undefined && "ref" in loaded) {
      loaded.ref.dispose();
    }
  });
});
