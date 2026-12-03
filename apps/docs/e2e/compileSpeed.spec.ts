// How fast the compile playground compiles, cold, for a reader on a phone (docs/plan.html "A
// compile playground", follow-ups): throttled as Lighthouse's simulated mobile profile is (1.6
// Mbit/s down, 150 ms round trip, the page's CPU 4× slower), and with nothing cached, the first
// focus loads the compiler and the compiled files show within COLD_BOUND_MS; an edit after that
// compiles within EDIT_BOUND_MS, from the page sending it to the worker to its answer. The download of the compiler (precompressed, test/compiler.test.ts bounds
// its size) is most of the cold time; Chromium's CPU throttling slows the page, not the worker.
//
// And, unthrottled, once the compiler runs (docs/plan.html "Faster everywhere", S4), a keystroke's
// output shows within KEYSTROKE_BOUND_MS, timed in the page from the input event to the new field
// in schema.graphql: under the 300 ms the compile used to wait for typing to stop.
//
// The bounds are loose, about twice what a run takes (the keystroke's, five times), so a slow
// runner does not fail it and a heavier compiler or a slower start does. Each run writes what it
// measured to the CI job's summary.
import { appendFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

/** From the first focus to the compiled files, cold (about 5 s locally). */
const COLD_BOUND_MS = 10_000;
/** One edit's compile round trip to the worker, as the page reports it (under 30 ms locally). */
const EDIT_BOUND_MS = 1000;
/** From a keystroke to its output, unthrottled (under 60 ms locally). */
const KEYSTROKE_BOUND_MS = 250;

/** The values of Lighthouse's simulated mobile profile (`mobileSlow4G`), applied through CDP. */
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

  // Timed in the page, to the status change itself (Playwright's polling would add to it).
  const cold = await status.evaluate(
    (element) =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        new MutationObserver((_, observer) => {
          if (element.getAttribute("data-state") === "Compiled") {
            observer.disconnect();
            resolve(Math.round(performance.now() - start));
          }
        }).observe(element, { attributes: true, attributeFilter: ["data-state"] });
        document.getElementById("compile-source")?.focus();
      }),
  );

  // An edit that adds a field: its compile is the one that shows it.
  const source = await editor.inputValue();
  await editor.fill(
    `${source}\n/** @gqlQueryField */\nexport function edited(): string {\n  return "";\n}\n`,
  );
  await expect(page.getByTestId("compile-file-schema.graphql")).toContainText("edited: String");
  await expect(status).toHaveAttribute("data-state", "Compiled");
  // data-ms: that compile's round trip to the worker, as "Compiled in N ms" says.
  const edit = Number(await status.getAttribute("data-ms"));

  const summary = [
    "### The compile playground, cold, on a throttled phone",
    "",
    "| Measure | Took | Bound |",
    "| --- | --: | --: |",
    `| First focus to compiled files | ${String(cold)} ms | ${String(COLD_BOUND_MS)} ms |`,
    `| An edit's compile, round trip to the worker | ${String(edit)} ms | ${String(EDIT_BOUND_MS)} ms |`,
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
  expect(edit, "an edit's compile round trip, ms").toBeLessThanOrEqual(EDIT_BOUND_MS);
});

test("a keystroke's output shows within 250 ms, once the compiler runs", async ({ page }) => {
  await page.goto("/compile");
  await expect(page.locator("html[data-hydrated=true]")).toBeAttached();
  await page.getByRole("textbox", { name: "models.ts" }).focus();
  await expect(page.getByTestId("compile-status")).toHaveAttribute("data-state", "Compiled");
  // Timed in the page: from the input event to the new field in schema.graphql.
  const keystroke = await page.locator("#compile-source").evaluate(
    (field: HTMLTextAreaElement) =>
      new Promise<number>((resolve) => {
        const output = document.querySelector('[data-testid="compile-file-schema.graphql"]');
        if (output === null) {
          throw new Error("no output");
        }
        const start = performance.now();
        new MutationObserver((_, observer) => {
          if (output.textContent.includes("typed: String")) {
            observer.disconnect();
            resolve(Math.round(performance.now() - start));
          }
        }).observe(output, { childList: true, subtree: true, characterData: true });
        field.value +=
          '\n/** @gqlQueryField */\nexport function typed(): string {\n  return "";\n}\n';
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }),
  );
  test.info().annotations.push({ type: "keystroke", description: `${String(keystroke)} ms` });
  const stepSummary = process.env["GITHUB_STEP_SUMMARY"];
  if (stepSummary !== undefined) {
    appendFileSync(
      stepSummary,
      `| A keystroke to its output, unthrottled | ${String(keystroke)} ms | ${String(KEYSTROKE_BOUND_MS)} ms |\n\n`,
    );
  }
  expect(keystroke, "a keystroke to its output, ms").toBeLessThanOrEqual(KEYSTROKE_BOUND_MS);
});
