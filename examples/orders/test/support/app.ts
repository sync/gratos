// Runs the orders app as real processes for the dev-loop tests (docs/plan.html M6, and "Faster
// everywhere", S8): a copy of src/ in a temporary directory (so edits never touch the checkout,
// and concurrent tasks such as codegen:check never see them), started with the exact `pnpm dev`
// command, and killed with its whole process group (the supervisor, the app, tsgo) on every path.
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const exampleDir = join(import.meta.dirname, "..", "..");

/** The `dev` script, as the tests run it: the `gratos` binary and its arguments. */
export const DEV_SCRIPT = "gratos dev --tsconfig src/tsconfig.json src/server.ts";

export interface DevCommand {
  readonly env: Record<string, string>;
  /** node's arguments: the `gratos` binary's file, then the script's arguments. */
  readonly args: Array<string>;
}

/** The file the `gratos` binary runs, as the example's dependency declares it. */
const gratosBin = (): string => {
  const directory = join(exampleDir, "node_modules", "gratos");
  const parsed: unknown = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const bin = typeof parsed === "object" && parsed !== null && "bin" in parsed ? parsed.bin : {};
  const file = typeof bin === "object" && bin !== null && "gratos" in bin ? bin.gratos : undefined;
  if (typeof file !== "string") {
    throw new Error("gratos declares no `gratos` binary");
  }
  return join(directory, file);
};

/**
 * The `dev` script of package.json, as node's arguments; `--restart` adds that flag (M6's restart
 * on every save).
 */
export const devCommand = (options: { readonly restart?: boolean } = {}): DevCommand => {
  const parsed: unknown = JSON.parse(readFileSync(join(exampleDir, "package.json"), "utf8"));
  const scripts =
    typeof parsed === "object" && parsed !== null && "scripts" in parsed ? parsed.scripts : {};
  const script =
    typeof scripts === "object" && scripts !== null && "dev" in scripts ? scripts.dev : undefined;
  if (script !== DEV_SCRIPT) {
    throw new Error(`examples/orders' dev script is ${String(script)}, not ${DEV_SCRIPT}`);
  }
  const [binary, command, ...args] = script.split(" ");
  if (binary !== "gratos" || command !== "dev") {
    throw new Error(`the dev script runs ${String(binary)} ${String(command)}, not gratos dev`);
  }
  return {
    env: {},
    args: [gratosBin(), "dev", ...(options.restart === true ? ["--restart"] : []), ...args],
  };
};

export interface AppCopy {
  readonly dir: string;
  readonly path: (relativePath: string) => string;
  readonly read: (relativePath: string) => string;
  readonly remove: () => void;
}

/** A copy of the app's src/ and package.json, resolving its dependencies through the example's. */
export const copyApp = (): AppCopy => {
  // The real path: macOS's tmpdir is a symlink, and the watcher reports real paths.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "gratos-orders-")));
  cpSync(join(exampleDir, "src"), join(dir, "src"), { recursive: true });
  cpSync(join(exampleDir, "package.json"), join(dir, "package.json"));
  symlinkSync(join(exampleDir, "node_modules"), join(dir, "node_modules"), "dir");
  const path = (relativePath: string) => join(dir, relativePath);
  return {
    dir,
    path,
    read: (relativePath) => readFileSync(path(relativePath), "utf8"),
    remove: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

/** A port that was free a moment ago (the app binds it itself, across restarts). */
export const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

export interface Running {
  readonly url: string;
  /** The pid of the process started (with `gratos dev`, the supervisor). */
  readonly pid: number;
  /** Everything the process tree wrote to stdout and stderr so far. */
  readonly output: () => string;
  /** How many times the supervisor restarted the app so far (`Gratos: restarted`). */
  readonly restarts: () => number;
  /** How many times the supervisor reloaded the app in place so far (`Gratos: reloaded`). */
  readonly reloads: () => number;
  /** The pids of the app processes started so far (`Gratos: app started (pid P)`), in order. */
  readonly pids: () => ReadonlyArray<number>;
  /** How many app processes have started so far. */
  readonly boots: () => number;
  /** Stops the process tree (SIGTERM, then SIGKILL) and waits for the watcher to exit. */
  readonly stop: () => Promise<void>;
  readonly exited: Promise<number | null>;
}

/** Set by Sources' checks (.sources/checks.json): their macOS sandbox refuses to start `ps`, which is setuid. */
export const withoutPs = process.env["GRATOS_TEST_WITHOUT_PS"] === "1";

/** The processes whose parent is `pid`, with their command lines. */
export const childrenOf = (pid: number): ReadonlyArray<{ pid: number; command: string }> =>
  execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null && Number(match[2]) === pid)
    .map((match) => ({ pid: Number(match?.[1]), command: match?.[3] ?? "" }));

/** Spawns node with `args` in `cwd` (its own process group), listening on PORT. */
export const start = async (
  cwd: string,
  args: ReadonlyArray<string>,
  env: Record<string, string>,
): Promise<Running> => {
  const port = await freePort();
  // A child never inherits the OTLP endpoint (src/tracing.ts): a developer's or a runner's own
  // setting would switch the exporter on behind a test's back. A test that wants it passes it.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== "OTEL_EXPORTER_OTLP_ENDPOINT"),
  );
  const child: ChildProcess = spawn(process.execPath, args, {
    cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...inherited, ...env, PORT: String(port), HOST: "127.0.0.1", NO_COLOR: "1" },
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
  });
  const killGroup = (signal: NodeJS.Signals) => {
    try {
      if (child.pid !== undefined) {
        process.kill(-child.pid, signal);
      }
    } catch {
      // The group is gone already.
    }
  };
  const stop = async () => {
    killGroup("SIGTERM");
    const timer = setTimeout(() => killGroup("SIGKILL"), 3000);
    await exited;
    clearTimeout(timer);
    // The server restarted by the watcher, or tsgo, may outlive the watcher: kill what is left.
    killGroup("SIGKILL");
  };
  return {
    url: `http://127.0.0.1:${port}/graphql`,
    pid: child.pid ?? -1,
    output: () => output,
    restarts: () => output.split("Gratos: restarted (").length - 1,
    reloads: () => output.split("Gratos: reloaded (").length - 1,
    pids: () =>
      [...output.matchAll(/Gratos: app started \(pid (\d+)\)/g)].map(([, pid]) => Number(pid)),
    boots: () => output.split("Gratos: app started (pid").length - 1,
    stop,
    exited,
  };
};

/** The session every test request carries: the seed user u-1 (a guest is refused). */
export const AUTHORIZATION = "Bearer u-1";

/** A GraphQL-over-HTTP request body. */
export interface Payload {
  readonly query?: string;
  readonly extensions?: {
    readonly persistedQuery: { readonly version: number; readonly sha256Hash: string };
  };
}

export interface Answer {
  readonly status: number;
  readonly body: unknown;
}

/** POSTs a GraphQL request; a connection error (the server is restarting) is undefined. */
export const post = async (url: string, payload: Payload): Promise<Answer | undefined> => {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/graphql-response+json",
        authorization: AUTHORIZATION,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000),
    });
    return { status: response.status, body: await response.json() };
  } catch {
    return undefined;
  }
};

/**
 * Polls `probe` every 20 ms until it returns a value, failing with `message` (and the process
 * output) after `timeoutMs`.
 */
export const until = async <A>(
  probe: () => Promise<A | undefined>,
  options: { readonly timeoutMs: number; readonly message: string; readonly app?: Running },
): Promise<A> => {
  const deadline = performance.now() + options.timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (performance.now() > deadline) {
      const output =
        options.app === undefined ? "" : `\n--- process output ---\n${options.app.output()}`;
      throw new Error(`Timed out after ${options.timeoutMs} ms: ${options.message}${output}`);
    }
    await sleep(20);
  }
};
