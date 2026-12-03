// How `gratos dev` reads one save's events (src/devSupervisor.ts, docs/plan.html "Faster
// everywhere", S8): ignored, a reload, a reload on a new TypeScript session, or a restart.
// examples/orders/test/dev.test.ts runs each case on the real process; this checks the choice.
import { afterEach, describe, expect, it } from "vitest";

import { classify, configChain } from "../src/devSupervisor.ts";
import type { ClassifyState } from "../src/devSupervisor.ts";
import { scratchProject } from "./support/scratch.ts";
import type { ScratchProject } from "./support/scratch.ts";

const projects: Array<ScratchProject> = [];
afterEach(() => {
  for (const project of projects.splice(0)) {
    project.remove();
  }
});

const ROOT = "/app/src";

const state = (overrides: Partial<ClassifyState> = {}): ClassifyState => {
  const files = new Set([`${ROOT}/models/Order.ts`, `${ROOT}/server.ts`]);
  return {
    root: ROOT,
    tsconfig: `${ROOT}/tsconfig.json`,
    chain: ["/app/tsconfig.base.json"],
    entry: `${ROOT}/server.ts`,
    packageJson: "/app/package.json",
    extensions: new Set([".ts", ".tsx", ".mts", ".cts"]),
    unversioned: new Set([`${ROOT}/server.ts`, `${ROOT}/tracing.ts`, "/repo/lib/index.ts"]),
    known: new Set(files),
    restartMode: false,
    exists: (path) => files.has(path),
    ...overrides,
  };
};

describe("gratos dev: one save's events", () => {
  it("reload an edited model on the warm session", () => {
    expect(classify([`${ROOT}/models/Order.ts`], state())).toEqual({
      relevant: true,
      renew: false,
      restart: undefined,
    });
  });

  it("ignore a file the program cannot match, under the root", () => {
    expect(classify([`${ROOT}/notes.md`, `${ROOT}/data.json`], state())).toEqual({
      relevant: false,
      renew: false,
      restart: undefined,
    });
  });

  it("renew the session for a file added or removed, whatever the event said", () => {
    const added = state({
      exists: (path) => path !== `${ROOT}/models/Order.ts`,
    });
    expect(classify([`${ROOT}/models/New.ts`], added)).toMatchObject({ renew: true });
    expect(added.known.has(`${ROOT}/models/New.ts`)).toBe(true);
    // Seen once: the next edit to it is an edit.
    expect(classify([`${ROOT}/models/New.ts`], added)).toMatchObject({ renew: false });
    expect(classify([`${ROOT}/models/Order.ts`], added)).toMatchObject({ renew: true });
    expect(added.known.has(`${ROOT}/models/Order.ts`)).toBe(false);
  });

  it("renew the session for the tsconfig or a config it extends, even outside the root", () => {
    expect(classify([`${ROOT}/tsconfig.json`], state())).toEqual({
      relevant: true,
      renew: true,
      restart: undefined,
    });
    expect(classify(["/app/tsconfig.base.json"], state())).toEqual({
      relevant: true,
      renew: true,
      restart: undefined,
    });
  });

  it("renew the session and restart for an event with no file name", () => {
    expect(classify([null], state())).toEqual({
      relevant: true,
      renew: true,
      restart: "a change the watcher could not name",
    });
  });

  it.each([
    ["the entry", `${ROOT}/server.ts`, "server.ts changed"],
    ["the app's package.json", "/app/package.json", "package.json changed"],
    ["a boot file", `${ROOT}/tracing.ts`, "tracing.ts changed"],
    ["a file outside the root the app loaded", "/repo/lib/index.ts", "index.ts changed"],
  ])("restart for %s, which a reload cannot reach", (_name, path, reason) => {
    expect(classify([path], state())).toMatchObject({ relevant: true, restart: reason });
  });

  it("restart for the first file a save changed, with the others in the same build", () => {
    expect(
      classify([`${ROOT}/models/Order.ts`, `${ROOT}/tracing.ts`, `${ROOT}/server.ts`], state()),
    ).toMatchObject({ relevant: true, renew: false, restart: "tracing.ts changed" });
  });

  it("under --restart, restart for any file under the root, whatever its extension", () => {
    const restartMode = state({ restartMode: true });
    expect(classify([`${ROOT}/models/Order.ts`], restartMode)).toMatchObject({
      relevant: true,
      restart: "Order.ts changed",
    });
    expect(classify([`${ROOT}/data.json`], restartMode)).toMatchObject({
      relevant: true,
      restart: "data.json changed",
    });
    // Outside the root, only what is watched by name counts.
    expect(classify(["/elsewhere/file.ts"], restartMode)).toMatchObject({ relevant: false });
  });
});

describe("gratos dev: the tsconfig's chain", () => {
  it("lists every config it extends, and takes allowJs as TypeScript does", () => {
    const project = scratchProject("dev-chain", {
      "base-off.json": '{ "compilerOptions": { "allowJs": false } }\n',
      "base-on.json": '{ "compilerOptions": { "allowJs": true } }\n',
      "nested/tsconfig.json": '{ "extends": "../base-off.json" }\n',
      "later-wins.json": '{ "extends": ["./base-off.json", "./base-on.json"] }\n',
      "earlier-only.json": '{ "extends": ["./base-on.json", "./nested"] }\n',
      "own-wins.json": '{ "extends": "./base-on.json", "compilerOptions": { "allowJs": false } }\n',
    });
    projects.push(project);
    // A later entry of `extends` overrides an earlier one.
    expect(configChain(project.path("later-wins.json"))).toEqual({
      chain: [project.path("base-off.json"), project.path("base-on.json")],
      missing: [],
      allowJs: true,
    });
    // ...through a nested chain too (a folder resolves to its tsconfig.json).
    expect(configChain(project.path("earlier-only.json"))).toEqual({
      chain: [
        project.path("base-on.json"),
        project.path("nested/tsconfig.json"),
        project.path("base-off.json"),
      ],
      missing: [],
      allowJs: false,
    });
    // A config's own option wins over what it extends.
    expect(configChain(project.path("own-wins.json")).allowJs).toBe(false);
  });

  it("gives each branch of a diamond its own value, as TypeScript does", () => {
    const project = scratchProject("dev-chain-diamond", {
      "base.json": '{ "compilerOptions": { "allowJs": true } }\n',
      "left.json": '{ "extends": "./base.json", "compilerOptions": { "allowJs": false } }\n',
      "right.json": '{ "extends": "./base.json" }\n',
      "tsconfig.json": '{ "extends": ["./left.json", "./right.json"] }\n',
    });
    projects.push(project);
    // right.json comes later and inherits base.json's true, though left.json read base.json first.
    expect(configChain(project.path("tsconfig.json"))).toEqual({
      chain: [project.path("left.json"), project.path("base.json"), project.path("right.json")],
      missing: [],
      allowJs: true,
    });
  });

  it("reads a package's tsconfig field, not its main, and takes checkJs as allowJs's default", () => {
    const project = scratchProject("dev-chain-package", {
      "node_modules/shared/package.json":
        '{ "name": "shared", "main": "index.js", "tsconfig": "base.json" }\n',
      "node_modules/shared/index.js": "module.exports = {};\n",
      "node_modules/shared/base.json": '{ "compilerOptions": { "checkJs": true } }\n',
      "tsconfig.json": '{ "extends": "shared" }\n',
    });
    projects.push(project);
    expect(configChain(project.path("tsconfig.json"))).toEqual({
      chain: [project.path("node_modules/shared/base.json")],
      missing: [],
      allowJs: true,
    });
  });

  it("follows a package's exports to its JSON config before its fields", () => {
    const project = scratchProject("dev-chain-exports", {
      "node_modules/shared/package.json":
        '{ "name": "shared", "exports": { ".": "./base.json" }, "tsconfig": "other.json" }\n',
      "node_modules/shared/base.json": '{ "compilerOptions": { "allowJs": true } }\n',
      "node_modules/shared/other.json": "{}\n",
      "tsconfig.json": '{ "extends": "shared" }\n',
    });
    projects.push(project);
    expect(configChain(project.path("tsconfig.json"))).toEqual({
      chain: [project.path("node_modules/shared/base.json")],
      missing: [],
      allowJs: true,
    });
  });

  it("names the files a missing config would be, so restoring it is seen", () => {
    const project = scratchProject("dev-chain-missing", {
      "tsconfig.json": '{ "extends": "./gone" }\n',
    });
    projects.push(project);
    expect(configChain(project.path("tsconfig.json"))).toEqual({
      chain: [],
      missing: [
        project.path("gone"),
        project.path("gone.json"),
        project.path("gone/tsconfig.json"),
      ],
      allowJs: false,
    });
  });
});
