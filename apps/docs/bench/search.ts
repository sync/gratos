// `pnpm --filter docs bench:search`: search as you type under load (docs/plan.html D6, "Done
// when"). 50 typists type at once against the real index, each keystroke a new
// Subscription.search that replaces (aborts) the typist's previous one, as the ⌘K palette does,
// and the bench measures, for every subscription, the time from subscribe (the request is sent)
// to its first stage (the first `event: next` is read, and holds the TITLES stage; any other first
// payload, such as an error, fails the run). The bound is p95 ≤ 50 ms, locally.
//
// The server is the host's own: the /graphql route of src/host/app.ts (effectRoute, trusted
// documents, the Effect layer, SSE) over NodeHttpServer, on the services the host builds, with
// the real SearchIndex over the committed content index. It runs in a child process, so the 50
// clients and the server do not share an event loop, and it is reached over loopback HTTP, the
// subscription sent by its persisted id, as the browser sends it.
//
// Each typist types its words one character at a time, a keystroke every 60 to 140 ms (a fixed
// pseudo-random sequence, the same on every run), and reads its last search to its end: a round
// ends once every subscription in it has. A first round warms the server up and is not counted.
// A subscription replaced before its first stage arrived has no latency; the bench counts those
// apart.
//
// It prints the result as JSON. `--warn-only` (CI's informational bench job, like F3's) prints a
// `::warning::` when p95 is over the bound and exits 0; without it, it exits 1. `--out <file>`
// also writes the result there, `--record` writes it to bench/docs-search.json at the repo root
// (run `pnpm fmt` after), and with GITHUB_STEP_SUMMARY set, a summary is appended to it.
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { cpus, totalmem } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { NodeHttpServer } from "@effect/platform-node";
import { Context, Effect, Layer, Scope } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { getRequest } from "relay-runtime";

import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { getSchema } from "../src/generated/schema.ts";
import { routesLayer, servicesWith } from "../src/host/app.ts";
import { Content } from "../src/services/Content.ts";
import { Pages } from "../src/services/Pages.ts";

/** The bound: p95 from subscribe to first stage, locally. */
export const BOUND_MS = 50;
const TYPISTS = 50;
/** What the typists type: words and phrases readers look for. */
const WORDS = [
  "relay",
  "subscription",
  "effect layer",
  "defer",
  "stream",
  "connection",
  "persisted",
  "nullability",
  "context",
  "interface",
  "union",
  "scalar",
  "directive",
  "resolver",
  "dataloader",
  "permissions",
];
const WORDS_PER_TYPIST = 3;

/** The server: started in a child process (`--serve`), which prints its port. */
const serve = async () => {
  const scope = Effect.runSync(Scope.make());
  const services = servicesWith({ probe: false, content: Content.layer, pages: Pages.layer });
  const layer = HttpRouter.serve(
    routesLayer(getSchema(), {
      mode: "production",
      load: () => Promise.reject(new Error("The bench serves /graphql only.")),
      report: () => {},
    }),
    { disableLogger: true, disableListenLog: true },
  ).pipe(
    Layer.provide(services),
    Layer.provideMerge(
      NodeHttpServer.layer(() => createHttpServer(), { port: 0, host: "127.0.0.1" }),
    ),
  );
  const context = await Effect.runPromise(Layer.buildWithScope(layer, scope));
  const { address } = Context.get(context, HttpServer.HttpServer);
  if (address._tag === "UnixPathAddress") {
    throw new Error("expected a TCP address");
  }
  process.stdout.write(`PORT ${address.port}\n`);
};

/** A fixed pseudo-random sequence (mulberry32), so every run types the same way. */
const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const { params } = getRequest(searchPaletteSubscription);

interface Sample {
  /** Subscribe to first stage, in ms; undefined when it was replaced first. */
  readonly ms: number | undefined;
}

interface Subscription {
  /** Resolves once its first stage is read, or once it ends without one (aborted first). */
  readonly sample: Promise<Sample>;
  /** Resolves once the subscription has ended: read to its end, aborted, or failed. */
  readonly ended: Promise<void>;
}

/**
 * One subscription: its sample resolves once its first stage is read (or it is aborted first),
 * and it reads the rest until its end or its abort, which `ended` waits for.
 */
const subscribe = (origin: string, query: string, signal: AbortSignal): Subscription => {
  const start = performance.now();
  // Resolving it again does nothing: the first sample counts.
  const { promise: sample, resolve: settle } = Promise.withResolvers<Sample>();
  const ended = (async () => {
    try {
      const response = await fetch(`${origin}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          documentId: params.id,
          operationName: params.name,
          variables: { query },
        }),
        signal,
      });
      if (response.status !== 200 || response.body === null) {
        throw new Error(`HTTP ${response.status}`);
      }
      const decoder = new TextDecoder();
      let text = "";
      let first = false;
      for await (const chunk of response.body) {
        text += decoder.decode(chunk, { stream: true });
        // A sample only for a first stage; an error payload throws, and fails the run.
        if (!first && firstStage(text) !== undefined) {
          first = true;
          settle({ ms: performance.now() - start });
        }
      }
      if (!text.includes("event: complete")) {
        throw new Error(`${query}: the stream ended without completing`);
      }
    } catch (error) {
      if (!signal.aborted) {
        throw error;
      }
    } finally {
      settle({ ms: undefined });
    }
  })().catch((error: unknown) => {
    process.stderr.write(`bench: ${String(error)}\n`);
    process.exitCode = 1;
  });
  return { sample, ended };
};

/** Whether a payload, with no errors, holds the TITLES stage (`data.search.stage`). */
const isTitles = (payload: unknown): boolean => {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  if ("errors" in payload && Array.isArray(payload.errors) && payload.errors.length > 0) {
    return false;
  }
  const data = "data" in payload ? payload.data : undefined;
  const search =
    typeof data === "object" && data !== null && "search" in data ? data.search : undefined;
  return (
    typeof search === "object" && search !== null && "stage" in search && search.stage === "TITLES"
  );
};

/**
 * The first stage of a subscription's event stream read so far: undefined until its first `next`
 * event is whole, "TITLES" once it is and holds that stage. Any other first payload (an error, as
 * the server sends for an unknown persisted id with a 200, or another stage) throws: it is not a
 * search to count.
 */
export const firstStage = (text: string): "TITLES" | undefined => {
  const frames = text.split(/\r?\n\r?\n/);
  // The last piece is not a whole frame until a blank line ends it.
  for (const frame of frames.slice(0, -1)) {
    const lines = frame.split(/\r?\n/);
    if (!lines.some((line) => /^event:\s*next$/.test(line))) {
      continue;
    }
    const data = lines
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      payload = undefined;
    }
    if (!isTitles(payload)) {
      throw new Error(`the first payload is not the TITLES stage: ${data.slice(0, 300)}`);
    }
    return "TITLES";
  }
  return undefined;
};

/** One typist: its words, a keystroke at a time; returns a sample per subscription. */
export const type = async (
  origin: string,
  index: number,
  words: ReadonlyArray<string> = Array.from(
    { length: WORDS_PER_TYPIST },
    (_, word) => WORDS[(index * WORDS_PER_TYPIST + word) % WORDS.length] ?? "relay",
  ),
): Promise<Array<Sample>> => {
  const next = random(index + 1);
  const subscriptions: Array<Subscription> = [];
  let controller: AbortController | undefined;
  // The typists start spread over the first keystroke's interval.
  await sleep(next() * 100);
  for (const word of words) {
    for (let length = 1; length <= word.length; length++) {
      controller?.abort();
      controller = new AbortController();
      subscriptions.push(subscribe(origin, word.slice(0, length), controller.signal));
      await sleep(60 + next() * 80);
    }
  }
  // The round ends once every subscription has: its last one reads to its end, and none outlives
  // the round (to overlap the next, or be cut off when the server stops).
  await Promise.all(subscriptions.map(({ ended }) => ended));
  return Promise.all(subscriptions.map(({ sample }) => sample));
};

const percentile = (sorted: ReadonlyArray<number>, p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN;

const round = (ms: number) => Math.round(ms * 10) / 10;

const run = async (origin: string) => {
  const all = (
    await Promise.all(Array.from({ length: TYPISTS }, (_, index) => type(origin, index)))
  ).flat();
  const measured = all.flatMap((sample) => (sample.ms === undefined ? [] : [sample.ms]));
  return { subscriptions: all.length, latencies: measured.toSorted((a, b) => a - b) };
};

if (import.meta.main) {
  const { values: flags } = parseArgs({
    options: {
      serve: { type: "boolean", default: false },
      "warn-only": { type: "boolean", default: false },
      out: { type: "string" },
      record: { type: "boolean", default: false },
    },
  });
  if (flags.serve) {
    await serve();
  } else {
    const child = spawn(process.execPath, [import.meta.filename, "--serve"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const port = await new Promise<number>((resolve, reject) => {
        const lines = createInterface({ input: child.stdout });
        lines.on("line", (line) => {
          const match = /^PORT (\d+)$/.exec(line);
          if (match !== null) {
            resolve(Number(match[1]));
          }
        });
        child.once("exit", (code) => {
          reject(new Error(`the server exited (${code})`));
        });
      });
      const origin = `http://127.0.0.1:${port}`;
      // Warm-up: not counted.
      await run(origin);
      const { subscriptions, latencies } = await run(origin);
      const p95 = round(percentile(latencies, 95));
      const runner = {
        platform: `${process.platform}-${process.arch}`,
        cpu: cpus()[0]?.model ?? "unknown",
        cores: cpus().length,
        memoryGb: Math.round(totalmem() / 2 ** 30),
        node: process.version,
      };
      const result = {
        runner,
        measures:
          "subscribe (request sent) to first stage (first event: next read), over loopback HTTP",
        typists: TYPISTS,
        subscriptions,
        n: latencies.length,
        replacedBeforeFirstStage: subscriptions - latencies.length,
        ms: {
          p50: round(percentile(latencies, 50)),
          p95,
          p99: round(percentile(latencies, 99)),
          max: round(latencies.at(-1) ?? Number.NaN),
        },
        boundMs: BOUND_MS,
        withinBound: p95 <= BOUND_MS,
      };
      const output = `${JSON.stringify(result, null, 2)}\n`;
      process.stdout.write(output);
      if (flags.out !== undefined) {
        writeFileSync(flags.out, output);
      }
      if (flags.record) {
        const path = join(import.meta.dirname, "..", "..", "..", "bench", "docs-search.json");
        writeFileSync(path, output);
        process.stderr.write(`bench: recorded ${path}\n`);
      }
      const summary = process.env["GITHUB_STEP_SUMMARY"];
      if (summary !== undefined && summary !== "") {
        appendFileSync(
          summary,
          [
            "### Docs search: subscribe to first stage",
            "",
            `${TYPISTS} typists, ${result.n} subscriptions measured (${result.replacedBeforeFirstStage} replaced first).`,
            "",
            "| p50 | p95 | p99 | max | bound (p95, local) |",
            "| --- | --- | --- | --- | --- |",
            `| ${result.ms.p50} ms | ${result.ms.p95} ms | ${result.ms.p99} ms | ${result.ms.max} ms | ${BOUND_MS} ms |`,
            "",
          ].join("\n"),
        );
      }
      if (!result.withinBound) {
        const message = `docs search: p95 ${p95} ms is over the ${BOUND_MS} ms bound`;
        if (flags["warn-only"]) {
          process.stdout.write(`::warning::${message}\n`);
        } else {
          process.stderr.write(`${message}\n`);
          process.exitCode = 1;
        }
      }
    } finally {
      child.kill();
    }
  }
}
