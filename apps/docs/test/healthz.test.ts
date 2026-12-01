// The healthcheck's commit (docs/plan.html D8, "Railway"; src/host/commit.ts): /healthz reports
// the commit a deploy wrote into apps/docs/deploy-commit.txt, and "unknown" without one, so the
// deploy workflows can wait until the site serves their own build. It stays no-store.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { NO_STORE } from "../src/host/caching.ts";
import { readCommit, UNKNOWN_COMMIT } from "../src/host/commit.ts";
import { serve } from "./support/serve.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";

const dir = mkdtempSync(join(tmpdir(), "docs-commit-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A commit file holding `text`. */
const file = (name: string, text: string): string => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};

const healthz = async (commit: string | undefined) => {
  const served = await serve({ commit });
  try {
    const response = await fetch(`${served.origin}/healthz`);
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
      contentType: response.headers.get("content-type"),
      body: (await response.json()) as unknown,
    };
  } finally {
    await served.close();
  }
};

describe("readCommit", () => {
  it("reads the commit the deploy wrote, its line break dropped", () => {
    expect(readCommit(file("commit", `${SHA}\n`))).toBe(SHA);
  });

  it("is unknown without the file", () => {
    expect(readCommit(join(dir, "missing"))).toBe(UNKNOWN_COMMIT);
  });

  it("is unknown for anything but a full commit SHA", () => {
    for (const text of ["", "main", SHA.slice(0, 7), SHA.toUpperCase(), `${SHA}\n${SHA}`]) {
      expect(readCommit(file("bad", text)), text).toBe(UNKNOWN_COMMIT);
    }
  });
});

describe("/healthz", () => {
  it("reports the commit from the file, never cached", async () => {
    expect(await healthz(readCommit(file("deployed", `${SHA}\n`)))).toEqual({
      status: 200,
      cacheControl: NO_STORE,
      contentType: "application/json",
      body: { commit: SHA },
    });
  });

  it('reports "unknown" without the file', async () => {
    expect(await healthz(readCommit(join(dir, "none")))).toEqual({
      status: 200,
      cacheControl: NO_STORE,
      contentType: "application/json",
      body: { commit: "unknown" },
    });
    // The host's default, as in dev and the tests.
    expect((await healthz(undefined)).body).toEqual({ commit: "unknown" });
  });
});
