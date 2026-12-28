// The two sites the comparison measures (docs/plan.html, "The comparison (V4)"), each a production
// build started afresh: from an image (BENCH_IMAGES=1: `docs-today` and `docs-vessel`), or, without
// it, from the builds in this checkout. Trace export is off on both.
import { execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { get } from "node:http";
import { fileURLToPath } from "node:url";

export const NAMES = ["today", "vessel"] as const;
export type Name = (typeof NAMES)[number];

/** A figure per site and round, by what it is of. */
export type Results = Map<string, Record<Name, Array<number>>>;

const PORTS: Readonly<Record<Name, number>> = { today: 4981, vessel: 4982 };
const images = process.env["BENCH_IMAGES"] === "1";
/** The processors a container may use; the measuring runs on the others (docs-vessel-compare.yml). */
const CPUS = process.env["BENCH_CPUS"];

export const originOf = (name: Name): string => `http://127.0.0.1:${PORTS[name]}`;

export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const answers = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    // A server that accepts and never answers is not there yet.
    get(url, { agent: false, signal: AbortSignal.timeout(5000) }, (response) => {
      response.resume();
      response.once("end", () => {
        resolve(response.statusCode === 200);
      });
      response.once("error", () => {
        resolve(false);
      });
    }).once("error", () => {
      resolve(false);
    });
  });

export interface Site {
  readonly origin: string;
  /** From its launch (the container's, for an image) to a docs page's first 200, in ms. */
  readonly ready: number;
  /** The memory it holds now, in MB. */
  readonly memory: () => number;
}

const launch = (name: Name): Pick<Site, "memory"> & { readonly stop: () => Promise<void> } => {
  const port = String(PORTS[name]);
  if (images) {
    const container = `bench-${name}`;
    execFileSync("docker", [
      "run",
      "--detach",
      "--rm",
      `--name=${container}`,
      `--publish=${port}:3000`,
      ...(CPUS === undefined ? [] : [`--cpuset-cpus=${CPUS}`]),
      `docs-${name}`,
    ]);
    return {
      memory: () => {
        const bytes = execFileSync(
          "docker",
          ["exec", container, "cat", "/sys/fs/cgroup/memory.stat"],
          { encoding: "utf8" },
        );
        // The processes' own, without the kernel's cache of files.
        return Number(/^anon (\d+)$/m.exec(bytes)?.[1] ?? Number.NaN) / 1e6;
      },
      stop: async () => {
        execFileSync("docker", ["rm", "--force", container]);
      },
    };
  }
  const app = fileURLToPath(new URL(name === "today" ? "../../docs/" : "../", import.meta.url));
  const child = spawn(
    process.execPath,
    name === "today"
      ? ["src/host.ts"]
      : ["node_modules/vessel-react/bin/vessel.mjs", "start", "--engine", "node"],
    {
      cwd: app,
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: port,
        OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
      },
      stdio: "ignore",
    },
  );
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
  });
  return {
    memory: () =>
      Number(execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" })) /
      1e3,
    stop: async () => {
      child.kill("SIGTERM");
      await exited;
    },
  };
};

/** Starts a site, has `measure` use it once it answers a docs page, and stops it. */
export const withSite = async (
  name: Name,
  measure: (site: Site) => Promise<void>,
): Promise<void> => {
  const from = performance.now();
  const { memory, stop } = launch(name);
  const origin = originOf(name);
  try {
    while (!(await answers(`${origin}/docs/getting-started`))) {
      if (performance.now() - from > 60_000) {
        throw new Error(`${name} did not answer within a minute.`);
      }
      await wait(5);
    }
    await measure({ origin, ready: performance.now() - from, memory });
  } finally {
    await stop();
  }
};

/** The sites in the order of round `round`: in turns, so neither is always the first. */
export const turns = (round: number): ReadonlyArray<Name> =>
  round % 2 === 0 ? NAMES : NAMES.toReversed();

export const record = (results: Results, what: string, name: Name, value: number): void => {
  const row = results.get(what) ?? { today: [], vessel: [] };
  row[name].push(value);
  results.set(what, row);
};

/** The value `part` of the way through `values`, sorted (0.5: the median). */
export const quantile = (values: ReadonlyArray<number>, part: number): number => {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (sorted.length - 1) * part;
  const below = sorted[Math.floor(at)] ?? Number.NaN;
  return below + ((sorted[Math.ceil(at)] ?? below) - below) * (at - Math.floor(at));
};

const shown = (value: number): string =>
  value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);

/**
 * Prints each figure's medians, with the middle half of its rounds, and how Vessel's compares: "none"
 * for a difference smaller than either site's spread between its quartiles. Writes every round's
 * figures to BENCH_OUT.
 */
export const report = (title: string, unit: string, results: Results): void => {
  const lines = [
    `### ${title} (${unit})`,
    "",
    "| | Today | Vessel | Vessel is |",
    "|---|---|---|---|",
  ];
  for (const [what, { today, vessel }] of results) {
    const cell = (values: ReadonlyArray<number>) =>
      `${shown(quantile(values, 0.5))} (${shown(quantile(values, 0.25))}–${shown(quantile(values, 0.75))})`;
    const spread = Math.max(
      ...[today, vessel].map((values) => quantile(values, 0.75) - quantile(values, 0.25)),
    );
    const [before, after] = [quantile(today, 0.5), quantile(vessel, 0.5)];
    const change = Math.round((after / before - 1) * 100);
    const same = after === before || Math.abs(after - before) < spread;
    const percent = `${change > 0 ? "+" : ""}${String(change)}%`;
    const compared = same ? "the same" : before === 0 ? "new" : percent;
    lines.push(`| ${what} | ${cell(today)} | ${cell(vessel)} | ${compared} |`);
  }
  process.stdout.write(`${lines.join("\n")}\n\n`);
  const out = process.env["BENCH_OUT"];
  if (out !== undefined) {
    writeFileSync(
      `${out}/${title.toLowerCase().replaceAll(/[^a-z]+/g, "-")}.json`,
      JSON.stringify({ title, unit, results: Object.fromEntries(results) }, null, 2),
    );
  }
};
