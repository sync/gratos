// A production start (docs/plan.html D0, "Done when"): `node src/host.ts` over the build loads
// gratos-server and effect once each (one copy of each package: the server build leaves them
// external, ssr.external in vite.config.ts), and never loads graphql, typescript, gratos/dev or Vite.
// Every module the process resolves is recorded (test/support/recordModules.ts), as in
// examples/orders/test/production.test.ts.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { appDir, until } from "./support/serve.ts";

const scratch = mkdtempSync(join(tmpdir(), "gratos-docs-modules-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });
  });

/** The modules a production start resolved, recorded until it rendered a page and stopped. */
const productionModules = async (): Promise<Array<string>> => {
  const modulesFile = join(scratch, "production.json");
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ["--import", join(import.meta.dirname, "support", "recordModules.ts"), "src/host.ts"],
    {
      cwd: appDir,
      // No trace endpoint: the start must load no exporter (src/tracing.ts).
      env: {
        ...process.env,
        OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
        OTEL_EXPORTER_OTLP_HEADERS: undefined,
        PORT: String(port),
        GRATOS_RECORD_MODULES: modulesFile,
      },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
  try {
    await until(
      async () => {
        // One attempt, headers and body, is bounded; a stalled one counts as a failed attempt.
        const signal = AbortSignal.timeout(5000);
        const response = await fetch(`http://127.0.0.1:${port}/docs/relay`, { signal }).catch(
          () => undefined,
        );
        const html = await response?.text().catch(() => undefined);
        // The Relay guide, with its deferred related-pages panel rendered.
        return response?.status === 200 && html?.includes('data-testid="related"') === true
          ? true
          : undefined;
      },
      { timeoutMs: 20_000, message: "the production server never rendered a page" },
    );
  } finally {
    child.kill("SIGTERM");
    await exited;
  }
  const parsed: unknown = JSON.parse(readFileSync(modulesFile, "utf8"));
  return Array.isArray(parsed) ? parsed.map(String) : [];
};

/** The package directory a module URL belongs to, for the package `name`. */
const packageRoots = (urls: Array<string>, pattern: RegExp) =>
  new Set(urls.flatMap((url) => pattern.exec(url)?.[0] ?? []));

describe("a production start", () => {
  it("loads gratos-server, effect and gqqql once each, and no graphql, compiler or Vite", async () => {
    const urls = await productionModules();
    // The recording works: the host, the build and the schema were resolved.
    expect(urls.some((url) => url.endsWith("/apps/docs/src/host.ts"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/apps/docs/build/server/index.js"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/apps/docs/src/generated/schema.ts"))).toBe(true);

    // One copy of each: every module of a package comes from one directory.
    const gratosServer = packageRoots(urls, /^.*\/gratos-server\/src\//);
    const effect = packageRoots(urls, /^.*\/node_modules\/effect\//);
    const gqqql = packageRoots(urls, /^.*\/node_modules\/@gqqql\/execution\//);
    expect(gratosServer.size).toBe(1);
    expect(effect.size).toBe(1);
    expect(gqqql.size).toBe(1);
    expect(urls.filter((url) => /\/node_modules\/graphql\//.test(url))).toEqual([]);

    expect(urls.filter((url) => /\/node_modules\/typescript\/|\/typescript@/.test(url))).toEqual(
      [],
    );
    expect(urls.filter((url) => url.endsWith("/gratos/src/dev.ts"))).toEqual([]);
    expect(urls.filter((url) => /\/node_modules\/vite\//.test(url))).toEqual([]);
    // Without OTEL_EXPORTER_OTLP_ENDPOINT, no OTLP exporter is loaded.
    expect(urls.some((url) => url.endsWith("/apps/docs/src/tracing.ts"))).toBe(true);
    expect(urls.filter((url) => /\/observability\/Otlp/.test(url))).toEqual([]);
    // The content index is built at build time: no markdown parser or highlighter at runtime.
    expect(
      urls.filter((url) => /\/node_modules\/(?:marked|shiki|@shikijs\/[^/]+)\//.test(url)),
    ).toEqual([]);
  });

  it("builds a server that bundles none of them", () => {
    const server = readFileSync(new URL("build/server/index.js", appDir), "utf8");
    // Each package's own marker: effect's type ids, graphql's schema class, gratos-server's
    // abort reasons. None is in the build, so the host's copy is the only one.
    expect(server).not.toContain("~effect/");
    expect(server).not.toContain("class GraphQLSchema");
    expect(server).not.toContain("This operation was aborted");
  });
});
