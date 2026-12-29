// The compile playground in the browser (docs/plan.html "A compile playground", P3, "Done when"),
// against a running production build:
// - the first focus starts the worker: "Loading compiler…", then the output;
// - an edit updates both files, and a Gratos error shows its message, then clears once fixed;
// - every example compiles, in the worker, to the files the CLI generated for it;
// - a worker that never answers ends after 5 s, and the next edit compiles (its script is replaced
//   through route interception, so the production bundle has no test hook); a worker that cannot
//   load says so, keeps the code, and Retry loads it;
// - without JavaScript, the page shows the first example and both of the CLI's files for it;
// - the code lives in the address (P5): an edit writes `#code=…` without a history entry, even
//   while the compiler cannot load, and a reload brings the code back, compiled; a link opens its
//   code, never showing the example in between (its scripts held back); a broken link says so; a
//   new fragment in the same tab loads; picking an example drops the code, even within 300 ms of
//   an edit; no example is current while the editor holds the reader's code; "Copy link" copies
//   the typed code; a focus alone writes nothing; no request carries the code; "Skip to content"
//   keeps it, before and after hydration; past 2,000 characters, a note says the link is long, and
//   goes once the code is short again;
// - the option (P6): "Non-null" makes the fields non-null, "Semantically non-null" marks them
//   @semanticNonNull, the choice survives a reload through the address, and an unknown value in a
//   link opens with the default;
// - a docs sample's "Try it" (P7) opens its code here, with its option, compiled; a sample with
//   several files (P8) opens the files its schema comes from, joined under their names;
// - the worker serves every editor of the page ("Faster everywhere", S4): picking an example, once
//   the compiler has run, starts no new worker; picked while the compiler still loads, the old
//   example's code is never compiled into the new editor; a screen reader hears no compile while
//   the reader types, the last one once they stop, and at once what no keystroke caused.
import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import { LONG_LINK_CHARS, codeHref, encodeSource, fragmentCode } from "../app/compile/address.ts";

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
/** The editor's field, found even while hidden (the accessibility tree skips a hidden field). */
const field = (page: Page) => page.locator("#compile-source");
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
  await expect(file(page, "schema.ts")).toContainText("email: String");

  await editor(page).fill(withEmail.replace("readonly email: string", "readonly email: Email"));
  await expect(status(page)).toHaveAttribute("data-state", "Failed");
  await expect(page.getByTestId("compile-errors")).toContainText(
    "models.ts:10:19 - error: Unable to resolve type reference.",
  );

  await editor(page).fill(withEmail);
  await compiled(page);
  await expect(page.getByTestId("compile-errors")).toHaveCount(0);
  await expect(file(page, "schema.ts")).toContainText("email: String");
});

test("beside the editor, every file scrolls in a panel of the editor's height", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/compile");
  await hydrated(page);
  const height = (selector: string) =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().height);
  const field = await height("#compile-source");
  for (const name of ["schema.graphql", "schema.ts"]) {
    await page.getByRole("tab", { name }).click();
    const file = page.getByTestId(`compile-file-${name}`);
    await expect(file).toBeVisible();
    expect(await height(".playground-panel")).toBe(field);
    // The end of the file can be reached, and the tabs stay.
    await file.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const [end, panel] = await Promise.all([
      file.evaluate((element) => element.getBoundingClientRect().bottom),
      page
        .locator(".playground-panel")
        .evaluate((element) => element.getBoundingClientRect().bottom),
    ]);
    expect(end).toBeLessThanOrEqual(panel);
    await expect(page.getByRole("tab", { name })).toBeInViewport();
  }
});

test("every example compiles, in the worker, to the CLI's files", async ({ page }) => {
  // Opened on the last example, so each pick changes the editor's text: the value check below
  // then waits for the new editor, never focusing the one a pick replaces.
  await open(page, "/compile?example=enum");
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
  let refused = 0;
  await page.route(COMPILER, (route) => {
    refused += 1;
    return route.fulfill({ status: 404, body: "" });
  });
  await open(page);
  const source = `${committed("first-type", "models.ts")}\n// kept\n`;
  // The focus's compile fails to load the worker; then the edit's tries a new one, and fails too.
  await editor(page).focus();
  await expect.poll(() => refused).toBe(1);
  await expect(status(page)).toHaveAttribute("data-state", "unavailable");
  await editor(page).fill(source);
  await expect.poll(() => refused).toBe(2);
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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Compile");
});

/** A route handler that holds each request until `gate` opens. */
const held = (gate: Promise<void>) => async (route: Route) => {
  await gate;
  await route.continue();
};

/** The code the page's address holds, if any. */
const addressCode = (page: Page) => {
  const fragment = fragmentCode(new URL(page.url()).hash);
  return fragment.kind === "code" ? fragment.source : undefined;
};

const examples = (page: Page) => page.getByRole("navigation", { name: "Examples" });

/**
 * Holds every script the page loads until `release` (the compiler apart, held by its own
 * `release`): the page shows what it shows before hydration.
 */
const holdScripts = async (page: Page) => {
  const scripts = Promise.withResolvers<void>();
  const compiler = Promise.withResolvers<void>();
  await page.route("**/assets/*.js", held(scripts.promise));
  await page.route(COMPILER, held(compiler.promise));
  return { releaseScripts: scripts.resolve, releaseCompiler: compiler.resolve };
};

test.describe("the code in the address", () => {
  test("an edit is kept in the address, even when the compiler cannot load", async ({ page }) => {
    await page.route(COMPILER, (route) => route.fulfill({ status: 404, body: "" }));
    await open(page);
    const entries = await page.evaluate(() => history.length);
    const source = `${committed("first-type", "models.ts")}// kept\n`;
    await editor(page).fill(source);
    await expect(status(page)).toHaveAttribute("data-state", "unavailable");
    await expect(status(page)).toContainText("reload the page");
    // Already there when the message says so (the write does not wait out its 300 ms).
    expect(addressCode(page)).toBe(source);
    expect(new URL(page.url()).search).toBe("");
    expect(await page.evaluate(() => history.length)).toBe(entries);

    await page.unroute(COMPILER);
    await page.reload();
    await hydrated(page);
    await expect(editor(page)).toHaveValue(source);
    await compiled(page);
    expect(await fileText(page, "schema.graphql")).toBe(committed("first-type", "schema.graphql"));
  });

  test("a link shows its code, never the example in between", async ({ page }) => {
    const { releaseScripts, releaseCompiler } = await holdScripts(page);
    const source = committed("enum", "models.ts");
    await page.goto(codeHref(source), { waitUntil: "commit" });
    // Before hydration: the example's source and files are hidden, and the field takes no focus.
    await expect(field(page)).toBeAttached();
    await expect(field(page)).toBeHidden();
    await expect(file(page, "schema.graphql")).toBeHidden();
    expect(
      await field(page).evaluate((element) => {
        element.focus();
        return document.activeElement === element;
      }),
    ).toBe(false);

    releaseScripts();
    await hydrated(page);
    await expect(editor(page)).toBeVisible();
    await expect(editor(page)).toHaveValue(source);
    await expect(status(page)).toHaveText("Loading compiler…");
    await expect(file(page, "schema.graphql")).toHaveCount(0);
    releaseCompiler();
    await compiled(page);
    expect(await fileText(page, "schema.graphql")).toBe(committed("enum", "schema.graphql"));
    expect(await fileText(page, "schema.ts")).toBe(committed("enum", "schema.ts"));
    await expect(examples(page).locator("[aria-current]")).toHaveCount(0);
  });

  test("a broken link says so, and shows the example", async ({ page }) => {
    const { releaseScripts, releaseCompiler } = await holdScripts(page);
    releaseCompiler();
    await page.goto("/compile#code=not+base64", { waitUntil: "commit" });
    await expect(field(page)).toBeAttached();
    await expect(field(page)).toBeHidden();
    releaseScripts();
    await hydrated(page);
    await expect(status(page)).toHaveAttribute("data-state", "broken-link");
    await expect(editor(page)).toBeVisible();
    await expect(editor(page)).toHaveValue(committed("first-type", "models.ts"));
    await expect(file(page, "schema.graphql")).toBeVisible();
  });

  for (const path of ["/%63ompile", "/compile/", "/Compile", "/compile//"]) {
    test(`the page is the same at ${path}`, async ({ page }) => {
      const { releaseScripts, releaseCompiler } = await holdScripts(page);
      await page.goto(`${path}#code=not+base64`, { waitUntil: "commit" });
      await expect(field(page)).toBeAttached();
      // The example waits for the link's code (app/components/boot.ts).
      await expect(field(page)).toBeHidden();
      releaseScripts();
      releaseCompiler();
      await expect(status(page)).toHaveAttribute("data-state", "broken-link");
    });
  }

  test("a broken link pasted over code shows the example", async ({ page }) => {
    await page.goto(codeHref(committed("enum", "models.ts")));
    await hydrated(page);
    await compiled(page);
    await page.evaluate(() => {
      location.hash = "code=not+base64";
    });
    await expect(status(page)).toHaveAttribute("data-state", "broken-link");
    await expect(editor(page)).toHaveValue(committed("first-type", "models.ts"));
    expect(await fileText(page, "schema.graphql")).toBe(committed("first-type", "schema.graphql"));
    await expect(examples(page).locator("[aria-current]")).toHaveCount(1);
  });

  test("a broken link over a compile in flight ends that compile", async ({ page }) => {
    // A worker that says it is ready, then never answers: the link's compile waits on it.
    await page.route(COMPILER, (route) =>
      route.fulfill({ contentType: "text/javascript", body: "self.postMessage({ ready: true });" }),
    );
    await open(page);
    // A pasted link: React Router remounts the editor once (the new entry has no key), and the
    // next pasted link reaches the same editor, through hashchange.
    await page.evaluate(
      (hash) => {
        location.hash = hash;
      },
      `code=${encodeSource(committed("enum", "models.ts"))}`,
    );
    await expect(status(page)).toHaveAttribute("data-state", "compiling");
    await page.evaluate(() => {
      location.hash = "code=not+base64";
    });
    await expect(status(page)).toHaveAttribute("data-state", "broken-link");
    // Past the compile's 5 s deadline: it ended with its worker, and says nothing.
    await page.waitForTimeout(6000);
    await expect(status(page)).toHaveAttribute("data-state", "broken-link");
  });

  test("a code link pasted over a compile in flight compiles its own code", async ({ page }) => {
    await page.route(COMPILER, (route) =>
      route.fulfill({ contentType: "text/javascript", body: "self.postMessage({ ready: true });" }),
    );
    await open(page);
    const paste = (name: string) =>
      page.evaluate(
        (hash) => {
          location.hash = hash;
        },
        `code=${encodeSource(committed(name, "models.ts"))}`,
      );
    // The first paste remounts the editor; the second reaches it through hashchange.
    await paste("enum");
    await expect(status(page)).toHaveAttribute("data-state", "compiling");
    await page.waitForTimeout(4000);
    await paste("interface");
    await expect(editor(page)).toHaveValue(committed("interface", "models.ts"));
    // Past the first compile's deadline: it ended with its worker; the new code's compile runs.
    await page.waitForTimeout(2000);
    await expect(status(page)).toHaveAttribute("data-state", "compiling");
  });

  test("an example picked, then reloaded, still compiles and keeps an edit", async ({ page }) => {
    await open(page);
    await examples(page).getByRole("link", { name: "An enum" }).click();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    await page.reload();
    await hydrated(page);
    await editor(page).focus();
    await compiled(page);
    await editor(page).fill("/** @gqlType */\nexport class");
    await expect(status(page)).toHaveAttribute("data-state", "Failed");
    await expect(page).toHaveURL(/#code=/);
    await page.reload();
    await hydrated(page);
    await expect(editor(page)).toHaveValue("/** @gqlType */\nexport class");
  });

  test("Back from a link pasted over an example shows the example", async ({ page }) => {
    await open(page, "/compile?example=enum");
    await page.evaluate((code) => {
      location.hash = `code=${code}`;
    }, encodeSource("// pasted"));
    await expect(editor(page)).toHaveValue("// pasted");
    await page.goBack();
    await expect(page).toHaveURL(/\?example=enum$/);
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
  });

  test("a new fragment drops the last one's pending write", async ({ page }) => {
    await page.goto(codeHref("// linked\n"));
    await hydrated(page);
    await editor(page).fill("// edited\n");
    await page.evaluate(() => {
      location.hash = "content";
    });
    await page.waitForTimeout(600);
    expect(new URL(page.url()).hash).toBe("#content");
  });

  test("a new fragment in the same tab loads its code", async ({ page }) => {
    const loads = async (name: string) => {
      const source = committed(name, "models.ts");
      await page.evaluate(
        (hash) => {
          location.hash = hash;
        },
        `code=${encodeSource(source)}`,
      );
      await expect(editor(page)).toHaveValue(source);
      await compiled(page);
      expect(await fileText(page, "schema.graphql"), name).toBe(committed(name, "schema.graphql"));
    };
    // On a page that was loaded...
    await open(page);
    await loads("interface");
    // ...and on one entered through a client-side link, from another page.
    await open(page, "/docs/getting-started");
    await page.getByRole("banner").getByRole("link", { name: "Compile" }).click();
    await expect(page).toHaveURL(/\/compile$/);
    await loads("subscription");
  });

  test("picking an example drops the code, even within 300 ms of an edit", async ({ page }) => {
    await open(page, "/compile?example=enum");
    const pick = () => examples(page).getByRole("link", { name: "An enum" }).click();
    await editor(page).fill("// mine\n");
    await expect.poll(() => addressCode(page)).toBe("// mine\n");
    await expect(examples(page).locator("[aria-current]")).toHaveCount(0);
    await pick();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    expect(addressCode(page)).toBeUndefined();
    await expect(examples(page).getByRole("link", { name: "An enum" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // An edit, then the example at once: the edit's pending write never lands.
    await editor(page).fill("// quick\n");
    await pick();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    await page.waitForTimeout(600);
    expect(addressCode(page)).toBeUndefined();
    expect(new URL(page.url()).search).toBe("?example=enum");
  });

  test("no example is current once edited, or after reloading a link", async ({ page }) => {
    await open(page);
    await expect(examples(page).locator("[aria-current]")).toHaveCount(1);
    await editor(page).fill("// mine\n");
    // At once, before the address is written (300 ms after the edit).
    await expect(examples(page).locator("[aria-current]")).toHaveCount(0);
    expect(addressCode(page)).toBeUndefined();
    await expect.poll(() => addressCode(page)).toBe("// mine\n");
    await page.reload();
    await hydrated(page);
    await expect(editor(page)).toHaveValue("// mine\n");
    await expect(examples(page).locator("[aria-current]")).toHaveCount(0);
  });

  test("Copy link, right after typing, copies the typed code", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page);
    await editor(page).fill("// copied at once\n");
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const fragment = fragmentCode(new URL(copied).hash);
    expect(fragment).toEqual({ kind: "code", source: "// copied at once\n", fields: "nullable" });
  });

  test("a long link says so, until the code is short again", async ({ page }) => {
    const note = page.getByTestId("compile-long-link");
    const copy = page.getByRole("button", { name: "Copy link" });
    // Its base64url alone, 4 characters for every 3, is past the limit.
    const long = "a".repeat((LONG_LINK_CHARS * 3) / 4 + 3);
    await open(page, codeHref(long));
    const editorTop = () =>
      editor(page).evaluate((element) => element.getBoundingClientRect().top + scrollY);
    const top = await editorTop();
    const length = page.url().length;
    expect(length).toBeGreaterThan(LONG_LINK_CHARS);
    await expect(note).toHaveText(
      `This link is ${length.toLocaleString("en-US")} characters long. Some apps cut or refuse a link longer than 2,000 characters: to share this code, you can paste the code itself.`,
    );
    await expect(copy).toHaveAccessibleDescription(/characters long/);

    // Measured as the address takes each edit.
    await editor(page).fill(long.slice(0, 100));
    await expect.poll(() => addressCode(page)).toBe(long.slice(0, 100));
    await expect(note).toHaveCount(0);
    expect(await editorTop()).toBe(top);
    await expect(copy).not.toHaveAttribute("aria-describedby");
    await editor(page).fill(`${long}a`);
    await expect(note).toBeVisible();
    expect(page.url().length).toBeGreaterThan(length);
    await expect(note).toContainText(`${page.url().length.toLocaleString("en-US")} characters`);
  });

  test("a focus alone leaves the address as it is", async ({ page }) => {
    await open(page, "/compile?example=interface");
    await editor(page).focus();
    await compiled(page);
    await page.waitForTimeout(600);
    expect(new URL(page.url()).hash).toBe("");
    expect(new URL(page.url()).search).toBe("?example=interface");
  });

  test("no request the page makes carries the code", async ({ page }) => {
    const source =
      '/** @gqlType */\nexport class SecretModel {\n  /** @gqlField */\n  hidden: string = "x";\n}\n';
    const encoded = encodeSource(source);
    const leaks: Array<string> = [];
    page.on("request", (request) => {
      const referer = request.headers()["referer"] ?? "";
      for (const text of [request.url(), referer, request.postData() ?? ""]) {
        if (text.includes(encoded) || text.includes("SecretModel")) {
          leaks.push(`${request.method()} ${request.url()}`);
        }
      }
    });
    await page.goto(codeHref(source));
    await hydrated(page);
    await compiled(page);
    await editor(page).press("End");
    await editor(page).pressSequentially("// more\n");
    await expect.poll(() => addressCode(page)).toContain("// more");
    await page.getByRole("banner").getByRole("link", { name: "Docs" }).click();
    await hydrated(page);
    expect(leaks).toEqual([]);
  });

  test("Skip to content keeps the code, before and after hydration", async ({ page }) => {
    const source = committed("interface", "models.ts");
    const skip = async () => {
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("#content")).toBeFocused();
      expect(addressCode(page)).toBe(source);
    };
    const { releaseScripts, releaseCompiler } = await holdScripts(page);
    releaseCompiler();
    await page.goto(codeHref(source), { waitUntil: "commit" });
    await expect(page.locator("#content")).toBeAttached();
    await skip();
    releaseScripts();
    await hydrated(page);
    await expect(editor(page)).toHaveValue(source);

    await page.reload();
    await hydrated(page);
    await expect(editor(page)).toHaveValue(source);
    await skip();
    await page.reload();
    await hydrated(page);
    await expect(editor(page)).toHaveValue(source);
  });
});

/** One of the fields option's choices, by its exact label. */
const choice = (page: Page, label: string) => page.getByRole("radio", { name: label, exact: true });

test.describe("the fields option", () => {
  test("Non-null makes the fields non-null, and survives a reload", async ({ page }) => {
    await open(page);
    await expect(choice(page, "Nullable")).toBeChecked();
    await choice(page, "Non-null").check();
    await compiled(page);
    const sdl = await fileText(page, "schema.graphql");
    expect(sdl).toContain("viewer: User!");
    expect(sdl).toContain("name: String!");
    expect(new URL(page.url()).hash).toContain("&fields=non-null");
    await expect(examples(page).locator("[aria-current]")).toHaveCount(0);

    await page.reload();
    await hydrated(page);
    await expect(choice(page, "Non-null")).toBeChecked();
    await compiled(page);
    expect(await fileText(page, "schema.graphql")).toContain("name: String!");
  });

  test("Semantically non-null marks the fields @semanticNonNull", async ({ page }) => {
    await open(page);
    await choice(page, "Semantically non-null").check();
    await compiled(page);
    const sdl = await fileText(page, "schema.graphql");
    expect(sdl).toContain("name: String @semanticNonNull");
    expect(sdl).toContain("directive @semanticNonNull");
  });

  test("a link with an unknown value opens with the default", async ({ page }) => {
    await page.goto(`${codeHref(committed("first-type", "models.ts"))}&fields=bogus`);
    await hydrated(page);
    await expect(choice(page, "Nullable")).toBeChecked();
    await compiled(page);
    expect(await fileText(page, "schema.graphql")).toBe(committed("first-type", "schema.graphql"));
  });
});

test("a docs sample's Try it opens its code, compiled", async ({ page }) => {
  // A sample that sets strictSemanticNullability: its link carries the option.
  await open(page, "/docs/strict-semantic-nullability");
  const sample = page.locator('.code-sample[data-sample="strict-semantic-nullability"]').first();
  const source = readFileSync(
    new URL(
      `../content/samples/strict-semantic-nullability/${(await sample.locator(".code-file").textContent()) ?? ""}`,
      import.meta.url,
    ),
    "utf8",
  );
  await sample.getByRole("link", { name: "Try it in the compile playground" }).click();
  await expect(page).toHaveURL(/\/compile#code=.*&fields=semantic$/);
  await expect(editor(page)).toHaveValue(source);
  await expect(choice(page, "Semantically non-null")).toBeChecked();
  await compiled(page);
  expect(await fileText(page, "schema.graphql")).toContain("@semanticNonNull");
});

/** A file of the permissions-directives sample, without its trailing whitespace. */
const permissionsFile = (name: string) =>
  readFileSync(
    new URL(`../content/samples/permissions-directives/${name}`, import.meta.url),
    "utf8",
  ).trimEnd();

test("a sample with several files opens them joined, compiled", async ({ page }) => {
  await open(page, "/docs/permissions");
  const sample = page.locator('.code-sample[data-sample="permissions-directives"]');
  await sample.getByRole("link", { name: "Try it in the compile playground" }).click();
  await expect(page).toHaveURL(/\/compile#code=[\w-]+$/);
  await expect(editor(page)).toHaveValue(
    `// getAllUsers.ts\n${permissionsFile("getAllUsers.ts")}\n\n// directives.ts\n${permissionsFile("directives.ts")}\n`,
  );
  await compiled(page);
  const schema = await fileText(page, "schema.graphql");
  expect(schema).toContain("directive @assert(is: Role!) on FIELD_DEFINITION");
  expect(schema).toContain("getAllUsers: [User!] @assert(is: ADMIN)");
});

declare global {
  interface Window {
    /** How many workers the page started (countWorkers). */
    __workers?: number;
    /** Whether a worker said it is ready (countWorkers). */
    __ready?: boolean;
    /** The models.ts of every compile the page sent a worker (countWorkers). */
    __posted?: Array<string>;
  }
}

/** Counts the workers the page starts, and records their readiness and the sources sent. */
const countWorkers = (page: Page) =>
  page.addInitScript(() => {
    const Original = window.Worker;
    window.__workers = 0;
    window.__ready = false;
    window.__posted = [];
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        window.__workers = (window.__workers ?? 0) + 1;
        this.addEventListener("message", (event: MessageEvent<{ ready?: unknown }>) => {
          if (event.data.ready === true) {
            window.__ready = true;
          }
        });
      }

      override postMessage(message: { files?: { "models.ts"?: string } }): void {
        window.__posted?.push(message.files?.["models.ts"] ?? "");
        super.postMessage(message);
      }
    };
  });
const ready = (page: Page) => page.evaluate(() => window.__ready === true);
const posted = (page: Page) => page.evaluate(() => window.__posted ?? []);
const workers = (page: Page) => page.evaluate(() => window.__workers ?? 0);

test.describe("one worker for the page's editors", () => {
  test("picking an example, once the compiler has run, starts no new worker", async ({ page }) => {
    await countWorkers(page);
    await open(page, "/compile?example=first-type");
    await editor(page).focus();
    await compiled(page);
    expect(await workers(page)).toBe(1);
    await examples(page).getByRole("link", { name: "An enum" }).click();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    // The new editor's first focus compiles its example, on the same worker.
    await editor(page).focus();
    await expect(status(page)).toHaveText(/^Compiled in/);
    expect(await fileText(page, "schema.graphql")).toBe(committed("enum", "schema.graphql"));
    await editor(page).fill(`${committed("enum", "models.ts")}// edited\n`);
    await compiled(page);
    expect(await workers(page)).toBe(1);
  });

  for (const path of ["/compile/", "/%63ompile"]) {
    test(`picking an example at ${path} starts no new worker`, async ({ page }) => {
      await countWorkers(page);
      await open(page, path);
      await editor(page).focus();
      await compiled(page);
      await examples(page).getByRole("link", { name: "An enum" }).click();
      await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
      await editor(page).focus();
      await compiled(page);
      expect(await workers(page)).toBe(1);
      // And Back, to the address as it was.
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(editor(page)).toHaveValue(committed("first-type", "models.ts"));
      // A new document would have a count of its own.
      await editor(page).focus();
      await compiled(page);
      expect(await workers(page)).toBe(1);
      // A page Back must load again, then the examples: the address and the page agree still.
      await examples(page).getByRole("link", { name: "An interface" }).click();
      await page.getByRole("banner").getByRole("link", { name: "Docs" }).click();
      await expect(page).toHaveURL(/getting-started$/);
      await page.goBack();
      await expect(editor(page)).toHaveValue(committed("interface", "models.ts"));
    });
  }

  test("picked while the compiler loads, the old example is never compiled", async ({ page }) => {
    const compiler = Promise.withResolvers<void>();
    await page.route(COMPILER, held(compiler.promise));
    await countWorkers(page);
    await open(page, "/compile?example=first-type");
    // The first example's compile waits for the worker.
    await editor(page).focus();
    await expect(status(page)).toHaveText("Loading compiler…");
    await examples(page).getByRole("link", { name: "An enum" }).click();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    // A client navigation: the same document, so the worker it started is still the count's.
    expect(await workers(page)).toBe(1);
    compiler.resolve();
    // The worker loads, and is sent nothing: the first example's queued code was dropped, and the
    // new editor, not yet focused, still shows its example.
    await expect.poll(() => ready(page)).toBe(true);
    expect(await posted(page)).toEqual([]);
    await expect(status(page)).toHaveAttribute("data-state", "example");
    expect(await fileText(page, "schema.graphql")).toBe(committed("enum", "schema.graphql"));
    // Its first focus compiles its own example, on that worker.
    await editor(page).focus();
    await compiled(page);
    expect(await fileText(page, "schema.graphql")).toBe(committed("enum", "schema.graphql"));
    expect(await posted(page)).toEqual([committed("enum", "models.ts")]);
    expect(await workers(page)).toBe(1);
  });
});

test.describe("one worker for the page's editors, handed over", () => {
  test("focused while the handed-over worker loads, the new editor says so", async ({ page }) => {
    const compiler = Promise.withResolvers<void>();
    await page.route(COMPILER, held(compiler.promise));
    await countWorkers(page);
    await open(page, "/compile?example=first-type");
    await editor(page).focus();
    await expect(status(page)).toHaveText("Loading compiler…");
    await examples(page).getByRole("link", { name: "An enum" }).click();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    await editor(page).focus();
    await expect(status(page)).toHaveText("Loading compiler…");
    compiler.resolve();
    await compiled(page);
    expect(await posted(page)).toEqual([committed("enum", "models.ts")]);
    expect(await workers(page)).toBe(1);
  });

  test("an edit still waiting when an example is picked never reaches the new editor", async ({
    page,
  }) => {
    // A slow CPU, as on a loaded CI runner, makes it likely that React renders the new editor
    // after the edit's debounce (one frame) fires, while the old editor is still mounted: without
    // the check, the test failed on every run at this rate. When the new editor takes over first,
    // the test passes without exercising the check.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
    await countWorkers(page);
    await open(page, "/compile?example=first-type");
    await editor(page).focus();
    await compiled(page);
    const before = (await posted(page)).length;
    // An edit, and the example picked in the same task: the edit's compile is still waiting.
    await page.evaluate(() => {
      const field = document.querySelector<HTMLTextAreaElement>("#compile-source");
      const link = document.querySelector<HTMLAnchorElement>('nav a[href="/compile?example=enum"]');
      if (field === null || link === null) {
        throw new Error("no editor or example link");
      }
      field.value += "// waiting\n";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      link.click();
    });
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    await page.waitForTimeout(200);
    // Nothing was sent after the switch, and the new editor still shows its example.
    expect((await posted(page)).slice(before)).toEqual([]);
    await expect(status(page)).toHaveAttribute("data-state", "example");
  });

  test("an edit still waiting when Back leaves a fragment never reaches the entry's editor", async ({
    page,
  }) => {
    await countWorkers(page);
    await open(page, "/compile?example=first-type");
    // An entry with React Router's key, then one a fragment made, with its own editor.
    await examples(page).getByRole("link", { name: "An enum" }).click();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    await page.evaluate(() => {
      window.location.hash = "content";
    });
    await expect(page).toHaveURL(/#content$/);
    await editor(page).focus();
    await compiled(page);
    // A slow CPU makes it likely that React renders the restored entry's editor only after the
    // fragment's editor has had its hashchange and its debounce has fired (without the check,
    // the test failed on every run at this rate). The test checks that the fragment's editor was
    // still mounted at its hashchange, so that the edit made then reached it; React can still
    // replace it before the debounce fires, and the test then passes without exercising the check.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
    const before = (await posted(page)).length;
    // Back, and an edit to the fragment's editor on each side of its hashchange: one made as
    // Back lands (popstate, before it), still waiting then, and one made right after it.
    const mounted = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          // The fragment's editor, which both edits go to.
          const field = document.querySelector<HTMLTextAreaElement>("#compile-source");
          if (field === null) {
            throw new Error("no editor");
          }
          const type = (text: string) => {
            field.value += text;
            field.dispatchEvent(new Event("input", { bubbles: true }));
          };
          window.addEventListener(
            "popstate",
            () => {
              type("// waiting\n");
            },
            { once: true },
          );
          // After the editor's own listener, added on mount.
          window.addEventListener(
            "hashchange",
            () => {
              type("// after\n");
              resolve(field.isConnected);
            },
            { once: true },
          );
          window.history.back();
        }),
    );
    expect(mounted).toBe(true);
    await expect(page).not.toHaveURL(/#content/);
    await page.waitForTimeout(300);
    expect((await posted(page)).slice(before)).toEqual([]);
  });

  test("an editor React mounts once the browser is on a later entry is still its own entry's", async ({
    page,
  }) => {
    await countWorkers(page);
    await open(page, "/compile?example=first-type");
    // Three entries: an example, a draft (an example's editor holding typed code), a docs page.
    await examples(page).getByRole("link", { name: "An enum" }).click();
    await expect(editor(page)).toHaveValue(committed("enum", "models.ts"));
    await editor(page).focus();
    await compiled(page);
    await editor(page).press("End");
    await editor(page).pressSequentially("// draft");
    await expect(page).toHaveURL(/#code=/);
    const draft = await editor(page).inputValue();
    // The docs page's first load fails, so it has nothing cached and its next one fetches.
    await page.route("**/graphql**", (route) => route.abort());
    await page.getByRole("banner").getByRole("link", { name: "Docs" }).click();
    await expect(page).toHaveURL(/getting-started/);
    await page.unroute("**/graphql**");
    await page.goBack();
    await expect(page).toHaveURL(/#code=/);
    await page.goBack();
    await expect(editor(page)).toHaveValue(committed("first-type", "models.ts"));
    // Forward twice, with the docs page's data held: the browser is on the docs page's entry by
    // the time React (on a slow CPU) mounts the draft's editor, which stays while the data loads.
    await page.route("**/graphql**", () => {
      // Held: Back cancels the navigation that waits for it.
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
    await page.evaluate(() => {
      window.history.forward();
      window.history.forward();
    });
    await expect(page).toHaveURL(/getting-started/);
    // The draft's editor shows the draft's code, not the docs page's address's (none).
    await expect(editor(page)).toHaveValue(draft);
    await page.evaluate(() => {
      window.history.back();
    });
    await expect(page).toHaveURL(/#code=/);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const draftUrl = page.url();
    const before = (await posted(page)).length;
    // Back on its own entry, the editor compiles an edit and writes it to the address.
    await editor(page).focus();
    await editor(page).press("End");
    await editor(page).pressSequentially("// typed");
    await expect
      .poll(async () => (await posted(page)).slice(before).some((s) => s.includes("// typed")))
      .toBe(true);
    await expect(page).not.toHaveURL(draftUrl);
  });
});

test("a screen reader hears the last compile once typing stops, not each keystroke's", async ({
  page,
}) => {
  await open(page);
  const announced = page.getByTestId("compile-announced");
  await expect(announced).toHaveAttribute("role", "status");
  await editor(page).focus();
  // What no keystroke caused is said at once: loading, then the first compile.
  await expect(announced).toHaveText(/^Compiled in/);
  // While typing (a key every 100 ms, each compiled), the region does not change: its changes
  // are counted in data-changes.
  await announced.evaluate((element) => {
    element.dataset["changes"] = "0";
    new MutationObserver(() => {
      element.dataset["changes"] = String(Number(element.dataset["changes"]) + 1);
    }).observe(element, { childList: true, subtree: true, characterData: true });
  });
  await field(page).evaluate((element: HTMLTextAreaElement) => {
    element.setSelectionRange(element.value.length, element.value.length);
  });
  // The last keys leave a syntax error, so the last status differs from the first compile's.
  for (const key of ["/", "/", "a", "b", "Enter", "x", "("]) {
    await editor(page).press(key);
    await page.waitForTimeout(100);
  }
  // Each keystroke compiled: the visible status kept up.
  await expect(status(page)).toHaveAttribute("data-state", "Failed");
  await expect(announced).toHaveAttribute("data-changes", "0");
  // Once typing stops, it says the last compile.
  await expect(announced).toHaveText(/^Gratos reported errors\./);
});

test("a link pasted right after a keystroke is said at once, not after the typing pause", async ({
  page,
}) => {
  // The page's timers on Playwright's clock, from a fixed date: once paused (at a fixed time an
  // hour on, past any runner stall), only virtual time moves them.
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await editor(page).focus();
  await compiled(page);
  // A Gratos error (an unresolved type), so its status differs from the last compile's.
  const link = codeHref(
    "/** @gqlType */\nexport class User {\n  /** @gqlField */\n  friend: Friend;\n}\n",
  );
  await page.clock.pauseAt(new Date("2026-01-01T01:00:00Z"));
  await page.evaluate(
    (hash) => {
      const field = document.querySelector<HTMLTextAreaElement>("#compile-source");
      if (field === null) {
        throw new Error("no editor");
      }
      field.value += "x";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      // A new fragment the router does not see, so this editor takes it (its hashchange listener),
      // right after its own keystroke.
      history.replaceState(history.state, "", hash);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    },
    link.slice(link.indexOf("#")),
  );
  // The link's compile answers (the worker's message, not a timer), and the status line shows it.
  await expect(status(page)).toHaveAttribute("data-state", "Failed");
  // 20 ms of the page's time later it is said: typing's pause would hold it 300 ms.
  await page.clock.runFor(20);
  await expect(page.getByTestId("compile-announced")).toHaveText(/^Gratos reported errors\./);
});
