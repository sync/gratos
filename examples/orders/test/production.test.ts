// A production start (no GRATOS_DEV) never loads TypeScript, gratos/dev or the dev hooks
// (docs/plan.html M6 "Done when", and "Faster everywhere", S8): every module the server process
// resolves is recorded, and they are absent. Under `gratos dev`, the app process loads gratos/dev
// and the hooks but still no TypeScript, which only the supervisor loads: that recording finds
// it, so the recording works. Without OTEL_EXPORTER_OTLP_ENDPOINT, a production start loads no
// OTLP exporter either (F6).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { copyApp, devCommand, exampleDir, post, start, until } from "./support/app.ts";
import type { Running } from "./support/app.ts";

const scratch = mkdtempSync(join(tmpdir(), "gratos-orders-modules-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const recorder = join(import.meta.dirname, "support", "recordModules.ts");

/** The modules a server boot resolved, recorded until it answered a query and stopped. */
const modulesOf = async (
  name: string,
  cwd: string,
  env: Record<string, string>,
): Promise<Array<string>> => {
  const modulesFile = join(scratch, `${name}.json`);
  const server: Running = await start(cwd, ["--import", recorder, "src/server.ts"], {
    ...env,
    GRATOS_RECORD_MODULES: modulesFile,
  });
  try {
    await until(
      async () => {
        const answer = await post(server.url, { query: '{ order(id: "o-1") { id } }' });
        return answer?.status === 200 ? answer : undefined;
      },
      { timeoutMs: 15_000, message: `the ${name} server never answered`, app: server },
    );
  } finally {
    await server.stop();
  }
  const parsed: unknown = JSON.parse(readFileSync(modulesFile, "utf8"));
  return Array.isArray(parsed) ? parsed.map(String) : [];
};

const isTypescript = (url: string) => /\/node_modules\/typescript\/|\/typescript@/.test(url);
const isDevEntry = (url: string) => url.endsWith("/gratos/src/dev.ts");
const isDevHooks = (url: string) => url.endsWith("/gratos/src/devHooks.ts");
const isSupervisor = (url: string) => url.endsWith("/gratos/src/devSupervisor.ts");
/** A module of effect/observability, where the OTLP exporter lives (src/tracing.ts imports it). */
const isExporter = (url: string) => /\/effect\/dist\/observability\//.test(url);

describe("a production start", () => {
  it("never loads typescript", async () => {
    const urls = await modulesOf("production", exampleDir, {});
    // The recording works: the server, its generated schema and gqqql were resolved.
    expect(urls.some((url) => url.endsWith("/src/server.ts"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/src/generated/schema.ts"))).toBe(true);
    expect(urls.some((url) => url.includes("/node_modules/@gqqql/execution/"))).toBe(true);
    expect(urls.filter((url) => url.includes("/node_modules/graphql/"))).toEqual([]);
    expect(urls.filter(isTypescript)).toEqual([]);
    expect(urls.filter(isDevEntry)).toEqual([]);
    expect(urls.filter(isDevHooks)).toEqual([]);
    expect(urls.filter(isExporter)).toEqual([]);
    // The app's tracing module was loaded: it is what decides not to import the exporter.
    expect(urls.some((url) => url.endsWith("/src/tracing.ts"))).toBe(true);
  });

  it("matches the exporter's real module URL", () => {
    // The pattern above is not vacuous: it matches where effect/observability resolves to.
    const resolved = createRequire(import.meta.url).resolve("effect/observability");
    expect(isExporter(pathToFileURL(resolved).href)).toBe(true);
  });

  it("differs from `gratos dev`, whose app loads gratos/dev and the hooks, never typescript", async () => {
    // On a copy (the supervisor may write src/generated/), every node process recorded on its
    // own: the supervisor and the app.
    const app = copyApp();
    const prefix = join(scratch, "dev.json");
    try {
      const server: Running = await start(app.dir, devCommand().args, {
        // A file URL: a path with spaces would split NODE_OPTIONS into separate options.
        NODE_OPTIONS: `--import ${pathToFileURL(recorder).href}`,
        GRATOS_RECORD_MODULES: prefix,
        GRATOS_RECORD_MODULES_BY_PID: "1",
      });
      try {
        await until(
          async () => {
            const answer = await post(server.url, { query: '{ order(id: "o-1") { id } }' });
            return answer?.status === 200 ? answer : undefined;
          },
          { timeoutMs: 15_000, message: "gratos dev never answered", app: server },
        );
      } finally {
        await server.stop();
      }
      const recordings = readdirSync(scratch)
        .filter((file) => file.startsWith("dev.json."))
        .map((file): Array<string> => {
          const parsed: unknown = JSON.parse(readFileSync(join(scratch, file), "utf8"));
          return Array.isArray(parsed) ? parsed.map(String) : [];
        });
      const appUrls = recordings.find((urls) => urls.some((url) => url.endsWith("/src/server.ts")));
      const supervisorUrls = recordings.find((urls) => urls.some(isSupervisor));
      expect(appUrls).toBeDefined();
      expect(supervisorUrls).toBeDefined();
      // The app: gratos/dev and the hooks, a generation of the app, and no compiler.
      expect(appUrls?.some(isDevEntry)).toBe(true);
      expect(appUrls?.some(isDevHooks)).toBe(true);
      expect(appUrls?.some((url) => url.includes("/src/app.ts?gratos-dev="))).toBe(true);
      expect(appUrls?.filter(isTypescript)).toEqual([]);
      expect(appUrls?.filter(isSupervisor)).toEqual([]);
      // The supervisor loads TypeScript: the recording finds it where it is.
      expect(supervisorUrls?.some(isTypescript)).toBe(true);
    } finally {
      app.remove();
    }
  });
});
