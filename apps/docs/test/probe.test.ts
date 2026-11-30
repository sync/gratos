// The probe (src/services/Probe.ts) records how each slow resolver ended, for the browser tests.
// The host records only with DOCS_PROBE=1: otherwise every render would append to a list that
// lives as long as the process.
import { afterEach, describe, expect, it } from "vitest";

import { defaultServices } from "../src/host/app.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const opened: Array<Served> = [];

afterEach(async () => {
  for (const served of opened.splice(0)) {
    await served.close();
  }
});

describe("the host's probe", () => {
  it("records nothing when DOCS_PROBE is off", async () => {
    const served = await serve({ services: defaultServices({ probe: false }) });
    opened.push(served);
    const response = await fetch(`${served.origin}/demo/relay`);
    expect(response.status).toBe(200);
    // The page rendered with its deferred fragment and its streamed sections, all probed.
    expect(await response.text()).toContain("1 min read");
    expect(served.probe.ends()).toEqual([]);
  });

  it("records each probed resolver's end when DOCS_PROBE=1", async () => {
    const served = await serve({ services: defaultServices({ probe: true }) });
    opened.push(served);
    const response = await fetch(`${served.origin}/demo/relay`);
    expect(response.status).toBe(200);
    await response.text();
    expect(served.probe.ends()).toContainEqual({ field: "DemoPage.readingTime", end: "success" });
  });
});
