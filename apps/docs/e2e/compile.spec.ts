// The compile playground in the browser (docs/plan.html "A compile playground", P3, "Done when"),
// against a running production build:
// - the first focus starts the worker: "Loading compiler…", then the output;
// - an edit updates both files, and a Gratos error shows its message, then clears once fixed;
// - every example compiles, in the worker, to the files the CLI generated for it;
// - a worker that never answers ends after 5 s, and the next edit compiles (its script is replaced
//   through route interception, so the production bundle has no test hook); a worker that cannot
//   load says so, keeps the code, and Retry loads it;
// - without JavaScript, the page shows the first example and both of the CLI's files for it.
import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const examplesDir = new URL("../content/compile-examples/", import.meta.url);
const committed = (name: string, file: string) =>
  readFileSync(new URL(`${name}/${file}`, examplesDir), "utf8");

const EXAMPLES = [
  ["first-type", "A first type"],
  ["effect-resolver", "An Effect resolver"],
  ["subscription", "A subscription"],
  ["interface", "An interface"],
  ["enum", "An enum"],
] as const;

/** The compiler bundle, whatever its hash. */
const COMPILER = "**/assets/compiler-*.js";

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();
const editor = (page: Page) => page.getByRole("textbox", { name: "models.ts" });
const status = (page: Page) => page.getByTestId("compile-status");
const file = (page: Page, path: string) => page.getByTestId(`compile-file-${path}`);

/** The text of a generated file's panel, whichever tab is shown. */
const fileText = (page: Page, path: string) =>
  file(page, path).evaluate((element) => element.textContent ?? "");

const compiled = (page: Page) => expect(status(page)).toHaveAttribute("data-state", "Compiled");

const open = async (page: Page, path = "/compile") => {
  await page.goto(path);
  await hydrated(page);
};

test("the first focus loads the compiler, then compiles the example", async ({ page }) => {
  let requested = false;
  page.on("request", (request) => {
    requested ||= /\/assets\/compiler-[^/]*\.js$/.test(request.url());
  });
  // The compiler's download is held until the page has said it is loading.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route(COMPILER, async (route) => {
    await held;
    await route.continue();
  });
  await open(page);
  await expect(status(page)).toHaveAttribute("data-state", "example");
  // Nothing loads the compiler before the reader uses the editor.
  await page.waitForTimeout(500);
  expect(requested).toBe(false);

  const request = page.waitForRequest(COMPILER);
  await editor(page).focus();
  await Promise.all([request, expect(status(page)).toHaveText("Loading compiler…")]);
  release();
  await compiled(page);
  expect(await fileText(page, "schema.graphql")).toBe(committed("first-type", "schema.graphql"));
  expect(await fileText(page, "schema.ts")).toBe(committed("first-type", "schema.ts"));
});

test("an edit updates both files; a Gratos error shows, then clears", async ({ page }) => {
  await open(page);
  const source = committed("first-type", "models.ts");
  const withEmail = source.replace(
    "  readonly age: Int;\n",
    '  readonly age: Int;\n  /** @gqlField */\n  readonly email: string = "ada@example.com";\n',
  );
  expect(withEmail).not.toBe(source);
  await editor(page).fill(withEmail);
  await compiled(page);
  await expect(file(page, "schema.graphql")).toContainText("email: String");
  await page.getByRole("tab", { name: "schema.ts" }).click();
  await expect(file(page, "schema.ts")).toBeVisible();
  await expect(file(page, "schema.ts")).toContainText('name: "email"');

  await editor(page).fill(withEmail.replace("readonly email: string", "readonly email: Email"));
  await expect(status(page)).toHaveAttribute("data-state", "Failed");
  await expect(page.getByTestId("compile-errors")).toContainText(
    "models.ts:10:19 - error: Unable to resolve type reference.",
  );

  await editor(page).fill(withEmail);
  await compiled(page);
  await expect(page.getByTestId("compile-errors")).toHaveCount(0);
  await expect(file(page, "schema.ts")).toContainText('name: "email"');
});

test("every example compiles, in the worker, to the CLI's files", async ({ page }) => {
  await open(page);
  for (const [name, label] of EXAMPLES) {
    await page
      .getByRole("navigation", { name: "Examples" })
      .getByRole("link", { name: label })
      .click();
    await expect(page).toHaveURL(new RegExp(`[?&]example=${name}$`));
    await expect(editor(page)).toHaveValue(committed(name, "models.ts"));
    await editor(page).focus();
    await compiled(page);
    expect(await fileText(page, "schema.graphql"), name).toBe(committed(name, "schema.graphql"));
    expect(await fileText(page, "schema.ts"), name).toBe(committed(name, "schema.ts"));
  }
});

test("a compile that never ends stops after 5 s, and the next edit compiles", async ({ page }) => {
  // A worker that says it is ready, then never answers.
  await page.route(COMPILER, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "self.postMessage({ ready: true });" }),
  );
  await open(page);
  await editor(page).focus();
  await expect(status(page)).toHaveAttribute("data-state", "timed-out", { timeout: 10_000 });
  await expect(status(page)).toContainText("took more than 5 s");

  await page.unroute(COMPILER);
  await editor(page).press("End");
  await editor(page).pressSequentially("\n");
  await compiled(page);
  expect(await fileText(page, "schema.graphql")).toBe(committed("first-type", "schema.graphql"));
});

test("a compiler that cannot load keeps the code, and Retry loads it", async ({ page }) => {
  await page.route(COMPILER, (route) => route.fulfill({ status: 404, body: "" }));
  await open(page);
  const source = `${committed("first-type", "models.ts")}\n// kept\n`;
  await editor(page).fill(source);
  await expect(status(page)).toHaveAttribute("data-state", "unavailable");
  await expect(status(page)).toContainText("could not load");
  await expect(editor(page)).toHaveValue(source);

  await page.unroute(COMPILER);
  await page.getByRole("button", { name: "Retry" }).click();
  await compiled(page);
  await expect(editor(page)).toHaveValue(source);
});

test("without JavaScript, the page shows the first example and the CLI's files", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/compile");
  await expect(editor(page)).toHaveValue(committed("first-type", "models.ts"));
  // Both files show: the tabs need JavaScript.
  for (const path of ["schema.graphql", "schema.ts"]) {
    expect(await fileText(page, path)).toBe(committed("first-type", path));
    await expect(file(page, path)).toBeVisible();
  }
  // getByText skips <noscript>: the note is found by its class.
  await expect(page.locator(".playground-noscript")).toContainText("Compiling needs JavaScript.");
  await context.close();
});

test("the header links to the compile playground", async ({ page }) => {
  await open(page, "/");
  await page.getByRole("banner").getByRole("link", { name: "Compile" }).click();
  await expect(page).toHaveURL(/\/compile$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Compile models");
});
