// The healthcheck's deployment (docs/plan.html D8, "Railway"; src/host/deployment.ts): /healthz
// reports the commit and the deploy id a deploy wrote into apps/docs/deploy.json, and "unknown"
// for both without one, so the deploy workflows can wait until the site serves their own upload
// (a re-run of the live commit included). It stays no-store.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { NO_STORE } from "../src/host/caching.ts";
import { readDeployment, UNKNOWN_DEPLOYMENT } from "../src/host/deployment.ts";
import type { Deployment } from "../src/host/deployment.ts";
import { serve } from "./support/serve.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOY = "12345678901-2";

const dir = mkdtempSync(join(tmpdir(), "docs-deployment-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A deployment file holding `text`. */
const file = (name: string, text: string): string => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};

/** The file a deploy writes (`jq -n --arg commit … --arg deploy … '{$commit, $deploy}'`). */
const written = (commit: unknown, deploy: unknown): string =>
  `${JSON.stringify({ commit, deploy }, null, 2)}\n`;

const healthz = async (deployment: Deployment | undefined) => {
  const served = await serve({ deployment });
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

describe("readDeployment", () => {
  it("reads the commit and the deploy id the deploy wrote", () => {
    expect(readDeployment(file("deployed", written(SHA, DEPLOY)))).toEqual({
      commit: SHA,
      deploy: DEPLOY,
    });
  });

  it("is unknown without the file", () => {
    expect(readDeployment(join(dir, "missing"))).toEqual(UNKNOWN_DEPLOYMENT);
    expect(UNKNOWN_DEPLOYMENT).toEqual({ commit: "unknown", deploy: "unknown" });
  });

  it("is unknown, both fields, unless both are valid", () => {
    const bad = [
      "",
      SHA,
      `${SHA}\n${DEPLOY}`,
      "null",
      "[]",
      JSON.stringify({ commit: SHA }),
      JSON.stringify({ deploy: DEPLOY }),
      // A commit that is not a full lowercase SHA.
      written("main", DEPLOY),
      written(SHA.slice(0, 7), DEPLOY),
      written(SHA.toUpperCase(), DEPLOY),
      written(`${SHA}\n`, DEPLOY),
      // A deploy id that is not <run id>-<run attempt>.
      written(SHA, "12345678901"),
      written(SHA, "12345678901-"),
      written(SHA, "-2"),
      written(SHA, "run-2"),
      written(SHA, `${DEPLOY}\n`),
      written(SHA, 12_345_678_901),
      written(SHA, "unknown"),
    ];
    for (const text of bad) {
      expect(readDeployment(file("bad", text)), text).toEqual(UNKNOWN_DEPLOYMENT);
    }
  });
});

describe("/healthz", () => {
  it("reports the commit and the deploy id from the file, never cached", async () => {
    expect(await healthz(readDeployment(file("served", written(SHA, DEPLOY))))).toEqual({
      status: 200,
      cacheControl: NO_STORE,
      contentType: "application/json",
      body: { commit: SHA, deploy: DEPLOY },
    });
  });

  it('reports "unknown" for both without the file', async () => {
    expect(await healthz(readDeployment(join(dir, "none")))).toEqual({
      status: 200,
      cacheControl: NO_STORE,
      contentType: "application/json",
      body: { commit: "unknown", deploy: "unknown" },
    });
    // The host's default, as in dev and the tests.
    expect((await healthz(undefined)).body).toEqual({ commit: "unknown", deploy: "unknown" });
  });
});
