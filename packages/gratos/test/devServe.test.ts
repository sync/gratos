// serveDev (src/devServe.ts, docs/plan.html "Faster everywhere", S8) in a real node process, with
// this test as its supervisor over IPC: it switches to each generation the supervisor announces,
// answers GRATOS_ERROR for a failed one, retires the one before as a shutdown does (a grace, then
// interrupt, then release), joins its retirements on shutdown, and keeps one server span per
// traced request wherever the tracer is provided.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Option, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import type { DevErrorPayload } from "../src/devProtocol.ts";

/** A span as test/support/devServeTracer.ts prints it. */
const PrintedSpan = Schema.Struct({
  tracer: Schema.String,
  name: Schema.String,
  kind: Schema.String,
  spanId: Schema.String,
  traceId: Schema.String,
  parent: Schema.NullOr(Schema.String),
});
type PrintedSpan = typeof PrintedSpan.Type;
const decodeSpan = Schema.decodeUnknownOption(Schema.fromJsonString(PrintedSpan));

const boot = join(import.meta.dirname, "support", "devServeBoot.ts");

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

interface App {
  readonly child: ChildProcess;
  readonly url: (path: string) => string;
  readonly output: () => string;
  readonly spans: () => ReadonlyArray<PrintedSpan>;
  /** Sends generation `n` (with `error`, a failed one) and waits until it is applied. */
  readonly generation: (n: number, error?: DevErrorPayload) => Promise<void>;
  readonly exited: Promise<number | null>;
}

const apps: Array<App> = [];
afterEach(async () => {
  for (const app of apps.splice(0)) {
    app.child.kill("SIGKILL");
    await app.exited;
  }
});

const until = async (probe: () => boolean, message: string, app: App, timeoutMs = 10_000) => {
  const deadline = performance.now() + timeoutMs;
  while (!probe()) {
    if (performance.now() > deadline) {
      throw new Error(`Timed out: ${message}\n--- output ---\n${app.output()}`);
    }
    await sleep(10);
  }
};

const startApp = async (env: Record<string, string> = {}): Promise<App> => {
  const port = await freePort();
  const child = spawn(process.execPath, [boot], {
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...process.env, ...env, PORT: String(port), NO_COLOR: "1" },
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const applied = new Set<number>();
  let ready = false;
  child.on("message", (message: { type: string; generation?: number }) => {
    if (message.type === "gratos-dev:ready") {
      ready = true;
    } else if (message.type === "gratos-dev:applied" && message.generation !== undefined) {
      applied.add(message.generation);
    }
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
  });
  const app: App = {
    child,
    url: (path) => `http://127.0.0.1:${port}${path}`,
    output: () => output,
    spans: () =>
      output
        .split("\n")
        .filter((line) => line.startsWith("SPAN "))
        .flatMap((line) => Option.toArray(decodeSpan(line.slice("SPAN ".length)))),
    generation: async (n, error) => {
      await until(() => ready, "the app never said it was ready", app);
      child.send(
        error === undefined
          ? { type: "gratos-dev:generation", generation: n }
          : { type: "gratos-dev:generation", generation: n, error },
      );
      await until(() => applied.has(n), `generation ${n} was never applied`, app);
    },
    exited,
  };
  apps.push(app);
  await app.generation(1);
  return app;
};

const text = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  return { status: response.status, body: await response.text() };
};

describe("serveDev", () => {
  it("serves each generation, answers GRATOS_ERROR for a failed one, and retires the one before", async () => {
    const app = await startApp();
    expect(await text(app.url("/gen"))).toEqual({ status: 200, body: "1" });

    await app.generation(2);
    expect(await text(app.url("/gen"))).toEqual({ status: 200, body: "2" });
    await until(() => app.output().includes("released 1"), "generation 1 was not released", app);

    await app.generation(3, {
      message: "Gratos could not build the schema: broken",
      diagnostics: [{ message: "broken", file: "src/models/Order.ts", line: 3, column: 5 }],
      formatted: "broken",
    });
    const failed = await fetch(app.url("/any/path"), { method: "DELETE" });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({
      errors: [
        {
          message: "Gratos could not build the schema: broken",
          extensions: {
            code: "GRATOS_ERROR",
            diagnostics: [{ message: "broken", file: "src/models/Order.ts", line: 3, column: 5 }],
          },
        },
      ],
    });
    await until(() => app.output().includes("released 2"), "generation 2 was not released", app);

    await app.generation(4);
    expect(await text(app.url("/gen"))).toEqual({ status: 200, body: "4" });
    // A server middleware that replaces the request: served by the same generation.
    expect(await text(app.url("/old"))).toEqual({ status: 200, body: "4" });
    // The request log comes out as it does without serveDev.
    expect(app.output()).toContain("Sent HTTP response");
  });

  it("lets a request finish within the grace, and interrupts a streamed body after it", async () => {
    // A grace of 1 s, so a slow machine cannot push the release past it.
    const app = await startApp({ GRATOS_DEV_TEST_GRACE_MS: "1000" });
    // /slow is in flight on generation 1 when generation 2 is applied, and ends only when
    // generation 2 releases it, inside the grace: answered by generation 1.
    const slow = text(app.url("/slow"));
    await until(() => app.output().includes("slow started 1"), "/slow never started", app);
    await app.generation(2);
    expect(await text(app.url("/release"))).toEqual({ status: 200, body: "2" });
    expect(await slow).toEqual({ status: 200, body: "1" });

    const opened = await fetch(app.url("/stream"));
    const reader = opened.body?.getReader();
    if (reader === undefined) {
      throw new Error("no stream body");
    }
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 2\n\n");
    const ended = (async () => {
      try {
        while (!(await reader.read()).done) {
          // Until generation 2 retires.
        }
      } catch {
        // Interrupted mid-body.
      }
      return true;
    })();
    await app.generation(3);
    expect(await Promise.race([ended, sleep(5000, false)])).toBe(true);
    expect(await text(app.url("/gen"))).toEqual({ status: 200, body: "3" });
  });

  it("waits on shutdown for the generations still retiring", async () => {
    const app = await startApp({ RELEASE_MS: "300" });
    await app.generation(2);
    // Generation 1 takes 300 ms to release: the shutdown waits for it, then releases 2.
    app.child.kill("SIGTERM");
    await app.exited;
    const output = app.output();
    expect(output).toContain("released 1");
    expect(output).toContain("released 2");
    expect(output.indexOf("released 1")).toBeLessThan(output.indexOf("released 2"));
  });

  it("releases the current generation on shutdown even when a retiring one fails", async () => {
    const app = await startApp({ RELEASE_MS: "200", FAIL_RELEASE: "1" });
    await app.generation(2);
    // Logged when the retirement ends, without waiting for a shutdown.
    await until(
      () => app.output().includes("generation 1 cannot be released"),
      "the failed release was not logged",
      app,
    );
    app.child.kill("SIGTERM");
    await app.exited;
    const output = app.output();
    expect(output).toContain("generation 1 cannot be released");
    expect(output).toContain("released 2");
  });

  it("answers GRATOS_ERROR for a layer that serves nothing and fails to release, then reloads", async () => {
    const app = await startApp({ SERVE_NOTHING: "2" });
    await app.generation(2);
    const failed = await fetch(app.url("/gen"));
    expect(failed.status).toBe(500);
    expect(JSON.stringify(await failed.json())).toContain("generation 2 release failed");
    await app.generation(3);
    expect(await text(app.url("/gen"))).toEqual({ status: 200, body: "3" });
  });

  it("refuses to run without the supervisor's channel", async () => {
    const child = spawn(process.execPath, [boot], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PORT: String(await freePort()) },
    });
    let output = "";
    // Effect's runtime reports the defect through its logger.
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
      });
    }
    const code = await new Promise<number | null>((resolve) => {
      child.once("exit", resolve);
    });
    expect(code).not.toBe(0);
    expect(output).toContain("serveDev runs under `gratos dev`");
  });
});

const TRACEPARENT = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";

const traced = async (mode: string, path = "/gen", headers: Record<string, string> = {}) => {
  const app = await startApp({ TRACER: mode });
  await app.generation(2);
  expect((await text(app.url(path), { headers })).status).toBe(200);
  await until(
    () => app.spans().some((span) => span.name === "op"),
    "the operation span never ended",
    app,
  );
  await sleep(100);
  const spans = app.spans();
  const servers = spans.filter((span) => span.kind === "server");
  const [op] = spans.filter((span) => span.name === "op");
  return { servers, op };
};

describe("serveDev's request spans", () => {
  it("with the tracer in the generation: one server span, the root, or the header's child", async () => {
    const root = await traced("generation");
    expect(root.servers).toHaveLength(1);
    expect(root.servers[0]).toMatchObject({ tracer: "generation", parent: null });
    expect(root.op).toMatchObject({ tracer: "generation", parent: root.servers[0]?.spanId });

    const child = await traced("generation", "/gen", { traceparent: TRACEPARENT });
    expect(child.servers).toHaveLength(1);
    expect(child.servers[0]).toMatchObject({
      tracer: "generation",
      parent: "b7ad6b7169203331",
      traceId: "0af7651916cd43dd8448eb211c80319c",
    });
  });

  it("with the tracer provided at boot: one server span, the operation's parent", async () => {
    const { servers, op } = await traced("boot");
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({ tracer: "boot", parent: null });
    expect(op).toMatchObject({ tracer: "boot", parent: servers[0]?.spanId });
  });

  it("with one tracer at boot and another in the generation: only the generation's", async () => {
    const { servers, op } = await traced("both");
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({ tracer: "generation", parent: null });
    expect(op).toMatchObject({ tracer: "generation", parent: servers[0]?.spanId });
  });

  it("with tracing turned off at boot for a URL: no server span", async () => {
    const { servers, op } = await traced("both", "/untraced");
    expect(servers).toEqual([]);
    expect(op).toMatchObject({ tracer: "generation", parent: null });
  });
});
