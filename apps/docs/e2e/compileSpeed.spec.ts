// How fast the compile playground compiles, cold, for a reader on a phone (docs/plan.html "A
// compile playground", follow-ups): with Lighthouse's mobile throttling (1.6 Mbit/s down, 150 ms
// round trip, the page's CPU 4× slower), and nothing cached, the first focus loads the compiler
// and the compiled files show within COLD_BOUND_MS; an edit after that compiles, in the worker,
// within EDIT_BOUND_MS. The download of the compiler (precompressed, test/compiler.test.ts bounds
// its size) is most of the cold time; Chromium's CPU throttling slows the page, not the worker.
//
// The bounds are loose, about twice what a run takes, so a slow runner does not fail it and a
// heavier compiler or a slower start does. Each run writes what it measured to the CI job's
// summary.
import { appendFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

/** From the first focus to the compiled files, cold (about 5 s locally). */
const COLD_BOUND_MS = 10_000;
/** One edit's compile in the worker, as the page reports it (under 30 ms locally). */
const EDIT_BOUND_MS = 1000;

/** Lighthouse's mobile throttling (its `mobileSlow4G` settings). */
const KBPS = 1024 / 8;
const NETWORK = {
  offline: false,
  latency: 150,
  downloadThroughput: 1638.4 * KBPS,
  uploadThroughput: 750 * KBPS,
};
const CPU_SLOWDOWN = 4;

test("a cold compile on a throttled phone shows the files in time, and an edit compiles fast", async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", NETWORK);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });

  await page.goto("/compile");
  await expect(page.locator("html[data-hydrated=true]")).toBeAttached({ timeout: 30_000 });
  const editor = page.getByRole("textbox", { name: "models.ts" });
  const status = page.getByTestId("compile-status");

  const start = Date.now();
  await editor.focus();
  await expect(status).toHaveAttribute("data-state", "Compiled", { timeout: COLD_BOUND_MS * 2 });
  const cold = Date.now() - start;

  // An edit that adds a field: its compile is the one that shows it.
  const source = await editor.inputValue();
  await editor.fill(
    `${source}\n/** @gqlQueryField */\nexport function edited(): string {\n  return "";\n}\n`,
  );
  await expect(page.getByTestId("compile-file-schema.graphql")).toContainText("edited: String");
  await expect(status).toHaveAttribute("data-state", "Compiled");
  // "Compiled in N ms, in your browser.": the worker's time for that compile.
  const edit = Number(/^Compiled in (\d+) ms/.exec((await status.textContent()) ?? "")?.[1]);

  const summary = [
    "### The compile playground, cold, on a throttled phone",
    "",
    "| Measure | Took | Bound |",
    "| --- | --: | --: |",
    `| First focus to compiled files | ${String(cold)} ms | ${String(COLD_BOUND_MS)} ms |`,
    `| An edit's compile | ${String(edit)} ms | ${String(EDIT_BOUND_MS)} ms |`,
    "",
  ].join("\n");
  test.info().annotations.push({
    type: "compile speed",
    description: `cold ${String(cold)} ms, edit ${String(edit)} ms`,
  });
  const stepSummary = process.env["GITHUB_STEP_SUMMARY"];
  if (stepSummary !== undefined) {
    appendFileSync(stepSummary, `${summary}\n`);
  }

  expect(cold, "first focus to compiled files, ms").toBeLessThanOrEqual(COLD_BOUND_MS);
  expect(edit, "an edit's compile, ms").toBeLessThanOrEqual(EDIT_BOUND_MS);
});
