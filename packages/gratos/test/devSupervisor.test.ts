// How `gratos dev` reads one save's events (src/devSupervisor.ts, docs/plan.html "Faster
// everywhere", S8): ignored, a reload, a reload on a new TypeScript session, or a restart.
// examples/orders/test/dev.test.ts runs each case on the real process; this checks the choice.
import { describe, expect, it } from "vitest";

import { classify } from "../src/devSupervisor.ts";
import type { ClassifyState } from "../src/devSupervisor.ts";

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

  it("renew the session for an event with no file name", () => {
    expect(classify([null], state())).toEqual({
      relevant: true,
      renew: true,
      restart: undefined,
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
