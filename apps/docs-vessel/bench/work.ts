// Working on the site: a clean build ready to deploy, with its type check, and the time from
// saving a component to seeing it. It edits files of this checkout and puts them back, so it must
// be the only one at work there.
//
//   node bench/work.ts [rounds] [saves a round]
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

import { originOf, record, report, turns, wait } from "./sites.ts";
import type { Name, Results } from "./sites.ts";

declare global {
  interface Window {
    /** Says that a save shows, and when. */
    readonly benchShown: (save: string, at: number) => void;
  }
}

const rounds = Number(process.argv[2] ?? 8);
const saves = Number(process.argv[3] ?? 8);

const vessel = fileURLToPath(new URL("../", import.meta.url));
const docs = fileURLToPath(new URL("../../docs/", import.meta.url));

/** Both make the compiler's bundle first; Vessel's build checks the types itself. */
const BUILDS: Readonly<
  Record<
    Name,
    { readonly made: ReadonlyArray<string>; readonly run: ReadonlyArray<readonly [string, string]> }
  >
> = {
  today: {
    made: ["build", ".react-router", "app/compile/compiler.js"].map((path) => docs + path),
    run: [
      [docs, "build"],
      [docs, "typecheck"],
    ],
  },
  vessel: {
    made: [
      ...[".vessel", "public", "lib/generated"].map((path) => vessel + path),
      `${docs}app/compile/compiler.js`,
    ],
    run: [[vessel, "vessel:build"]],
  },
};

const builds: Results = new Map();
for (let round = 0; round < rounds; round += 1) {
  for (const name of turns(round)) {
    const { made, run } = BUILDS[name];
    for (const path of made) {
      rmSync(path, { recursive: true, force: true });
    }
    const from = performance.now();
    for (const [cwd, script] of run) {
      const { status, stdout } = spawnSync("pnpm", ["run", script], { cwd, encoding: "utf8" });
      if (status !== 0) {
        throw new Error(`${name}: ${script} failed.\n${stdout}`);
      }
    }
    record(builds, "a clean build, types checked", name, (performance.now() - from) / 1000);
  }
}
report("Build", "s", builds);

/** The saved change: a mark in the page, which a save gives a new number. */
const mark = (tag: string) => (text: string, save: number) =>
  text.replace(tag, `${tag} data-save="${String(save)}"`);
const LOGO = { file: `${docs}app/components/logo.tsx`, change: mark('className="logo"') };
const EDITS = {
  "the layout, in each app's own folder": {
    today: { file: `${docs}app/root.tsx`, change: mark('name="color-scheme"') },
    vessel: { file: `${vessel}app/layout.tsx`, change: mark('name="color-scheme"') },
  },
  "the logo, which both take from apps/docs": { today: LOGO, vessel: LOGO },
};

const develop = (name: Name) => {
  const port = new URL(originOf(name)).port;
  const child = spawn(
    process.execPath,
    name === "today"
      ? ["src/host.ts"]
      : ["node_modules/vessel-react/bin/vessel.mjs", "dev", "--engine=node", "--no-open"],
    {
      cwd: name === "today" ? docs : vessel,
      env: { ...process.env, PORT: port, ...(name === "today" ? { DOCS_DEV: "1" } : null) },
      stdio: "ignore",
    },
  );
  return () => child.kill("SIGTERM");
};

const seen: Results = new Map();
const running: Array<() => boolean> = [];
const browser = await chromium.launch();
try {
  for (const name of turns(1)) {
    const stop = develop(name);
    running.push(stop);
    const page = await browser.newPage();
    /** When each save showed: the page says so, at the change that shows it. */
    const shown = new Map<string, number>();
    await page.exposeFunction("benchShown", (save: string, at: number) => {
      shown.set(save, shown.get(save) ?? at);
    });
    // In each document: a save may load the page again.
    await page.addInitScript(() => {
      let last: string | undefined;
      new MutationObserver(() => {
        const save = document.querySelector<HTMLElement>("[data-save]")?.dataset["save"];
        if (save !== undefined && save !== last) {
          last = save;
          window.benchShown(save, Date.now());
        }
      }).observe(document, { childList: true, subtree: true, attributeFilter: ["data-save"] });
    });
    const url = `${originOf(name)}/docs/getting-started`;
    const deadline = performance.now() + 60_000;
    while (performance.now() < deadline) {
      const answered = await page.goto(url).then(
        (answer) => answer?.ok() === true,
        () => false,
      );
      if (answered) {
        break;
      }
      await wait(200);
    }
    await page.locator("html[data-hydrated=true]").waitFor({ state: "attached" });
    // Vite may load the page again, once it has found all it must prepare.
    await wait(3000);
    for (const [what, edit] of Object.entries(EDITS)) {
      const { file, change } = edit[name];
      const original = readFileSync(file, "utf8");
      try {
        // The first save of a file is a warm-up.
        for (let save = 0; save <= saves; save += 1) {
          const text = change(original, save);
          if (text === original) {
            throw new Error(`There is nothing to change in ${file}.`);
          }
          shown.clear();
          const from = Date.now();
          writeFileSync(file, text);
          // The first: the logo is in the header and in the drawer.
          await page
            .locator(`[data-save="${String(save)}"]`)
            .first()
            .waitFor({ state: "attached" });
          await wait(700);
          const at = shown.get(String(save));
          if (at === undefined) {
            throw new Error(`${name}: the page never said that it shows save ${String(save)}.`);
          }
          if (save > 0) {
            record(seen, what, name, at - from);
          }
        }
      } finally {
        writeFileSync(file, original);
      }
      await wait(1000);
    }
    await page.close();
    stop();
  }
} finally {
  for (const stop of running) {
    stop();
  }
  await browser.close();
}
report("From saving to seeing", "ms", seen);
