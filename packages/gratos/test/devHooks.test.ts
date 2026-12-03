// The module hooks `gratos dev` gives the app (src/devHooks.ts, docs/plan.html "Faster
// everywhere", S8), in a real node process: an entry imported at `?gratos-dev=N` is a new copy,
// and so is what it imports under the reload root; a file loaded without a version keeps one
// copy, and so do node_modules and files outside the root. The files loaded without a version
// are reported over IPC.
import { spawn } from "node:child_process";
import { realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { Option, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { isAppMessage } from "../src/devProtocol.ts";

import { scratchProject } from "./support/scratch.ts";
import type { ScratchProject } from "./support/scratch.ts";

const hooks = pathToFileURL(join(import.meta.dirname, "..", "src", "devHooks.ts")).href;

const projects: Array<ScratchProject> = [];
afterEach(() => {
  for (const project of projects.splice(0)) {
    project.remove();
  }
});

const MAIN = `import { token } from "./boot.ts";
const load = (n) => import(new URL(\`./app.ts?gratos-dev=\${n}\`, import.meta.url).href);
const a = await load(1);
const b = await load(2);
const again = await load(1);
process.send({
  type: "result",
  leafCopies: a.value !== b.value,
  sameGenerationOnce: a.value === again.value,
  leafEvaluations: globalThis.leafEvaluations,
  bootOnce: a.token === token && b.token === token,
  outsideOnce: a.shared === b.shared,
  commonJsOnce: a.legacy === b.legacy && a.typed === b.typed,
  queriesApart: a.spaced !== a.plus,
  dependencyOnce: a.dep === b.dep,
  lazy: (await a.later()) !== (await b.later()),
});
setTimeout(() => process.exit(0), 50);
`;

const FILES = {
  "src/main.ts": MAIN,
  "src/boot.ts": 'export const token = Symbol("boot");\n',
  "src/app.ts": `export { token } from "./boot.ts";
export { value } from "./leaf.ts";
export { shared } from "../outside/shared.ts";
export { dep } from "dep";
export { default as legacy } from "./legacy.cjs";
export { flag as spaced } from "./flags.ts?mode=a%20b";
export { flag as plus } from "./flags.ts?mode=a+b";
export { default as typed } from "./typed.cts";
export const later = async () => (await import("./lazy.ts")).lazy;
`,
  "src/leaf.ts":
    "globalThis.leafEvaluations = (globalThis.leafEvaluations ?? 0) + 1;\nexport const value = {};\n",
  "src/lazy.ts": "export const lazy = {};\n",
  "src/flags.ts": "export const flag = {};\n",
  // CommonJS: one cache, by file name, so never versioned.
  "src/legacy.cjs": "module.exports = {};\n",
  "src/typed.cts": "const typed: object = {};\nmodule.exports = typed;\n",
  "outside/shared.ts": "export const shared = {};\n",
  "src/node_modules/dep/package.json":
    '{ "name": "dep", "type": "module", "exports": "./index.js" }\n',
  "src/node_modules/dep/index.js": "export const dep = {};\n",
};

/** What the entry above sends once it has loaded its generations. */
const Result = Schema.Struct({
  type: Schema.Literal("result"),
  leafCopies: Schema.Boolean,
  sameGenerationOnce: Schema.Boolean,
  leafEvaluations: Schema.Number,
  bootOnce: Schema.Boolean,
  outsideOnce: Schema.Boolean,
  commonJsOnce: Schema.Boolean,
  queriesApart: Schema.Boolean,
  dependencyOnce: Schema.Boolean,
  lazy: Schema.Boolean,
});
const decodeResult = Schema.decodeUnknownOption(Result);

interface Run {
  readonly result: Option.Option<typeof Result.Type>;
  readonly loaded: ReadonlyArray<string>;
  readonly stderr: string;
}

/** Runs `entry` with the hooks, the reload root `root`, and collects what it sends. */
const run = (entry: string, root: string): Promise<Run> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", hooks, entry], {
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      env: { ...process.env, GRATOS_DEV_ROOT: root, GRATOS_DEV_EXTENSIONS: ".ts,.tsx,.mts,.cts" },
    });
    let result: Option.Option<typeof Result.Type> = Option.none();
    const loaded: Array<string> = [];
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("message", (message: unknown) => {
      if (isAppMessage(message) && message.type === "gratos-dev:loaded") {
        loaded.push(...message.files);
      } else if (Option.isNone(result)) {
        result = decodeResult(message);
      }
    });
    child.once("error", reject);
    child.once("exit", () => resolve({ result, loaded, stderr }));
  });

describe("the dev hooks", () => {
  it("version what a generation imports under the root, and nothing else", async () => {
    const project = scratchProject("dev-hooks", FILES);
    projects.push(project);
    const root = realpathSync(project.path("src"));
    const { result, loaded, stderr } = await run(project.path("src/main.ts"), root);
    expect(stderr).toBe("");
    expect(Option.getOrUndefined(result)).toMatchObject({
      // A generation's import under the root is its own copy, once per generation.
      leafCopies: true,
      sameGenerationOnce: true,
      leafEvaluations: 2,
      // A lazy import inherits its importer's generation.
      lazy: true,
      // Loaded without a version at boot: one copy, one identity, in every generation.
      bootOnce: true,
      // Outside the root, and under node_modules: never versioned.
      outsideOnce: true,
      dependencyOnce: true,
      // CommonJS, which a query would not copy: loaded once, and reported.
      commonJsOnce: true,
      // A query of the app's own keeps its bytes: two queries Node keeps apart stay apart.
      queriesApart: true,
    });
    // Reported: what loaded without a version, outside node_modules.
    expect([...loaded].toSorted()).toEqual(
      [
        project.path("outside/shared.ts"),
        project.path("src/boot.ts"),
        project.path("src/legacy.cjs"),
        project.path("src/main.ts"),
        project.path("src/typed.cts"),
      ].toSorted(),
    );
  });

  it("compare the root as a real path, however the app is reached", async () => {
    const project = scratchProject("dev-hooks-link", FILES);
    projects.push(project);
    const link = project.path("linked");
    symlinkSync(project.path("src"), link, "dir");
    const { result, stderr } = await run(join(link, "main.ts"), realpathSync(project.path("src")));
    expect(stderr).toBe("");
    expect(Option.getOrUndefined(result)).toMatchObject({
      leafCopies: true,
      leafEvaluations: 2,
      bootOnce: true,
    });
  });
});
