// The process a deploy runs (docs/plan.html, "The docs site on Vessel", V4): what /healthz says,
// where its traces go, and what SIGTERM does to the requests in flight. Vessel gives those 2.5 s,
// where the site's own host gives them 15 s (apps/docs/test/shutdown.test.ts): the search gate
// holds them here for less than that, and for more. Each test starts a server of its own, on the
// build in .vessel/build.
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";
import { Schema } from "effect";
import { getRequest } from "relay-runtime";

import { DEPLOYMENT_FILE } from "../../docs/src/host/deployment.ts";
import searchPaletteSubscription from "../../docs/src/generated/relay/searchPaletteSubscription.graphql.ts";
import searchQuery from "../../docs/src/generated/relay/searchQuery.graphql.ts";

const app = fileURLToPath(new URL("../", import.meta.url));

/** The port `server` takes. */
const portOf = async (server: ReturnType<typeof createServer>): Promise<number> => {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
};

const closed: Array<() => Promise<void>> = [];

test.afterEach(async () => {
  for (const close of closed.splice(0)) {
    await close();
  }
});

/** A server of its own, once it answers /healthz. */
const start = async (env: Readonly<Record<string, string>> = {}) => {
  const probe = createServer();
  const port = await portOf(probe);
  await new Promise((resolve) => {
    probe.close(resolve);
  });
  const child = spawn(
    process.execPath,
    ["node_modules/vessel-react/bin/vessel.mjs", "start", "--engine", "node", "--port", `${port}`],
    {
      cwd: app,
      env: { ...process.env, DOCS_PROBE: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let log = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk: Buffer) => {
      log += chunk.toString();
    });
  }
  const exited = new Promise<{ readonly at: number; readonly code: number | null }>((resolve) => {
    child.once("exit", (code) => {
      resolve({ at: performance.now(), code });
    });
  });
  closed.push(async () => {
    child.kill("SIGKILL");
    await exited;
  });
  const origin = `http://127.0.0.1:${port}`;
  await expect
    .poll(
      () =>
        fetch(`${origin}/healthz`).then(
          ({ status }) => status,
          () => 0,
        ),
      {
        timeout: 20_000,
      },
    )
    .toBe(200);
  return { origin, exited, stop: () => child.kill("SIGTERM"), log: () => log };
};

const post = (artifact: Parameters<typeof getRequest>[0], accept: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", accept },
  body: JSON.stringify({
    documentId: getRequest(artifact).params.id,
    variables: { query: "relay" },
  }),
});

/** An answer, read to its end, or to where it was cut. */
const read = async (answer: Promise<Response>) => {
  let status = 0;
  let text = "";
  let whole = false;
  try {
    const response = await answer;
    status = response.status;
    const decoder = new TextDecoder();
    for await (const chunk of response.body ?? []) {
      text += decoder.decode(chunk, { stream: true });
    }
    whole = true;
  } catch {
    // The connection was closed first.
  }
  return { status, text, whole, at: performance.now() };
};

/** A search page, a query and a subscription, all held at the gate, which opens `after` ms later. */
const holdThree = async (origin: string, after: number) => {
  await fetch(`${origin}/__search-gate/hold?releaseAfterMs=${after}`, { method: "POST" });
  const from = performance.now();
  const page = read(fetch(`${origin}/search?q=relay`));
  const query = read(
    fetch(`${origin}/graphql`, post(searchQuery, "application/graphql-response+json")),
  );
  const stream = read(
    fetch(`${origin}/graphql`, post(searchPaletteSubscription, "text/event-stream")),
  );
  await expect.poll(async () => (await fetch(`${origin}/__search-gate`)).text()).toBe('{"held":3}');
  return { from, page, query, stream };
};

test("SIGTERM ends the open searches at once, and lets requests under 2.5 s finish", async () => {
  const { origin, exited, stop } = await start();
  const { from, page, query, stream } = await holdThree(origin, 1800);
  const signalled = performance.now();
  expect(signalled - from).toBeLessThan(1500);
  stop();
  // Its client subscribes again, to the next instance.
  const search = await stream;
  expect(search).toMatchObject({ status: 200, whole: true });
  expect(search.text).toContain("event: next");
  expect(search.text).not.toContain("event: complete");
  expect(search.at - signalled).toBeLessThan(500);

  const [html, json] = await Promise.all([page, query]);
  expect(html).toMatchObject({ status: 200, whole: true });
  expect(html.text).toContain("</html>");
  expect(json).toMatchObject({ status: 200, whole: true });
  expect(json.text).toContain('"search"');
  expect(html.at - from).toBeGreaterThan(1700);
  const { at, code } = await exited;
  expect(code).toBe(0);
  expect(at - signalled).toBeLessThan(3500);
});

test("SIGTERM cuts a request still running after 2.5 s, and the process ends", async () => {
  const { origin, exited, stop } = await start();
  const { page, query, stream } = await holdThree(origin, 8000);
  const signalled = performance.now();
  stop();
  expect(await stream).toMatchObject({ status: 200, whole: true });
  for (const cut of await Promise.all([page, query])) {
    expect(cut).toMatchObject({ status: 0, whole: false });
    expect(cut.at - signalled).toBeGreaterThan(2000);
    expect(cut.at - signalled).toBeLessThan(3500);
  }
  const { at, code } = await exited;
  expect(code).toBe(0);
  expect(at - signalled).toBeLessThan(5500);
});

test("/healthz says which deploy it is", async () => {
  const none = await start();
  expect(await (await fetch(`${none.origin}/healthz`)).json()).toEqual({
    commit: "unknown",
    deploy: "unknown",
  });
  const file = `${app}${DEPLOYMENT_FILE}`;
  const deployment = { commit: "0123456789abcdef0123456789abcdef01234567", deploy: "12-1" };
  // `wx`: never over a real one.
  writeFileSync(file, JSON.stringify(deployment), { flag: "wx" });
  try {
    const { origin } = await start();
    const response = await fetch(`${origin}/healthz`);
    expect(await response.json()).toEqual(deployment);
    expect(response.headers.get("cache-control")).toBe("no-store");
  } finally {
    rmSync(file);
  }
});

/** What these tests read of an export (OTLP/JSON). */
const TracesBody = Schema.fromJsonString(
  Schema.Struct({
    resourceSpans: Schema.Array(
      Schema.Struct({
        scopeSpans: Schema.Array(
          Schema.Struct({
            spans: Schema.Array(
              Schema.Struct({
                name: Schema.String,
                traceId: Schema.String,
                spanId: Schema.String,
                parentSpanId: Schema.optional(Schema.String),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);

/** A collector of traces, which answers each export, or none. */
const collector = async (answers: boolean) => {
  const bodies: Array<string> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      bodies.push(body);
      if (answers) {
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      }
    });
  });
  const endpoint = `http://127.0.0.1:${await portOf(server)}`;
  closed.push(async () => {
    server.closeAllConnections();
    server.close();
  });
  const spans = () =>
    bodies.flatMap((body) =>
      Schema.decodeSync(TracesBody)(body).resourceSpans.flatMap((entry) =>
        entry.scopeSpans.flatMap((scope) => scope.spans),
      ),
    );
  return { endpoint, bodies, spans };
};

test("a page's trace holds its loader, its query and the resolvers, sent before the process ends", async () => {
  const { endpoint, bodies, spans } = await collector(true);
  const { origin, exited, stop } = await start({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint });
  expect((await fetch(`${origin}/docs/relay`)).status).toBe(200);
  stop();
  expect((await exited).code).toBe(0);
  expect(bodies.join("")).toContain("gratos-docs");
  const [load] = spans().filter(({ name }) => name === "ssr.load");
  const [query] = spans().filter(({ name }) => name === "graphql pageQuery");
  expect(load).toBeDefined();
  expect(query?.parentSpanId).toBe(load?.spanId);
  const trace = spans().filter(({ traceId }) => traceId === load?.traceId);
  expect(trace.some(({ name }) => name.startsWith("resolve "))).toBe(true);
});

test("a collector that never answers does not hold the process", async () => {
  const { endpoint, bodies } = await collector(false);
  const { origin, exited, stop, log } = await start({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint });
  await (await fetch(`${origin}/docs/relay`)).text();
  const signalled = performance.now();
  stop();
  const { at, code } = await exited;
  expect(code).toBe(0);
  expect(bodies.length).toBeGreaterThan(0);
  expect(at - signalled).toBeLessThan(5500);
  expect(log()).not.toContain("exceeded");
});
