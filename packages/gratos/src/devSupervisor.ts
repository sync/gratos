// `gratos dev`: the supervisor of the dev loop (docs/plan.html "Faster everywhere", S8).
//
//   gratos dev [--tsconfig <path>] [--restart] <entry>
//
// It keeps one TypeScript 7 session warm, watches the files, generates the schema, and runs the
// app as `node --import <src/devHooks.ts> <entry>` with GRATOS_DEV=1 and an IPC channel. On a
// save it regenerates and sends the app the next generation, which serveDev (src/devServe.ts)
// loads and serves in the same process. It restarts the app instead when a reload cannot reach the
// change:
// 1. a changed file is one the app loaded without a version (its boot files, a workspace
//    package's source, a CommonJS file), its entry, or its package.json;
// 2. the app exited or crashed: the next save starts it;
// 3. the app did not apply a generation within 30 s of being sent it, or of its start;
// 4. a build rewrote a configured output the app loaded without a version;
// 5. the app has reloaded 200 times since it started (each reload keeps its module records);
// 6. it runs as `gratos dev --restart`: every save restarts, as M6's `node --watch-path` did, with
//    the session kept warm, and without the hooks.
//
// The session is renewed when the set of files the tsconfig matches changes (tsgo does not list a
// folder again), when the tsconfig or a config it extends changes, when tsgo has exited, and once
// after a build on a reused session fails with anything but the models' diagnostics.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, watch } from "node:fs";
import type { Dirent, FSWatcher } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

import { layer as NodeServicesLayer } from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { parse as parseJsonc } from "jsonc-parser";

import { GRATOS_ERROR } from "./devApi.ts";
import { devError, unexpectedError } from "./devErrors.ts";
import { EXTENSIONS_ENV, ROOT_ENV, isAppMessage } from "./devProtocol.ts";
import type { DevErrorPayload, SupervisorMessage } from "./devProtocol.ts";
import { generateOn } from "./generate.ts";
import type { GenerateResult, GratsError, SessionSource } from "./generate.ts";
import { acquireSession, tsgoProcess } from "./ts/session.ts";
import type { Session } from "./ts/session.ts";

export interface DevOptions {
  /** The app's tsconfig.json (the one with the `gratos` key). */
  readonly tsconfig: string;
  /** The app's entry, run with node. */
  readonly entry: string;
  /** Restart the app on every save instead of reloading it. */
  readonly restart: boolean;
}

/** Defaults the tests make small, through GRATOS_DEV_TEST_LIMITS (a JSON object). */
interface Limits {
  readonly debounceMs: number;
  readonly appliedTimeoutMs: number;
  readonly maxReloads: number;
  readonly stopTimeoutMs: number;
}

const DEFAULT_LIMITS: Limits = {
  debounceMs: 10,
  appliedTimeoutMs: 30_000,
  maxReloads: 200,
  stopTimeoutMs: 5000,
};

/** GRATOS_DEV_TEST_LIMITS: any of the limits, as JSON. */
const LimitsJson = Schema.Struct({
  debounceMs: Schema.optional(Schema.Number),
  appliedTimeoutMs: Schema.optional(Schema.Number),
  maxReloads: Schema.optional(Schema.Number),
  stopTimeoutMs: Schema.optional(Schema.Number),
});

const limitsFromEnv = (): Limits => {
  const raw = process.env["GRATOS_DEV_TEST_LIMITS"];
  if (raw === undefined) {
    return DEFAULT_LIMITS;
  }
  return { ...DEFAULT_LIMITS, ...Schema.decodeUnknownSync(LimitsJson)(JSON.parse(raw)) };
};
const log = (line: string): void => {
  // oxlint-disable-next-line no-console -- the console's write-error handling (see devServe.ts).
  console.error(line);
};

const TS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];
const JS_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];
const NODE_MODULES = `${sep}node_modules${sep}`;

/** The hooks module, beside this one: `.ts` in the workspace, `.js` in the published dist/. */
const hooksUrl = new URL(
  import.meta.url.endsWith(".ts") ? "./devHooks.ts" : "./devHooks.js",
  import.meta.url,
).href;

const realOrSelf = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** The fields of a tsconfig the supervisor reads; the rest is TypeScript's. */
const TsconfigJson = Schema.Struct({
  extends: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  compilerOptions: Schema.optional(Schema.Struct({ allowJs: Schema.optional(Schema.Boolean) })),
});
type TsconfigJson = typeof TsconfigJson.Type;

/** A tsconfig's fields, or None when it cannot be read or does not have their shape. */
const readTsconfig = (path: string): Option.Option<TsconfigJson> => {
  try {
    return Schema.decodeUnknownOption(TsconfigJson)(parseJsonc(readFileSync(path, "utf8")));
  } catch {
    return Option.none();
  }
};

/** The spellings TypeScript tries for an `extends` entry. */
const candidates = (base: string) => [base, `${base}.json`, join(base, "tsconfig.json")];

/** Where a tsconfig's `extends` entry points, as TypeScript resolves it; undefined if missing. */
const resolveExtends = (from: string, specifier: string): string | undefined => {
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    return candidates(resolve(dirname(from), specifier)).find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    );
  }
  const require = createRequire(from);
  for (const candidate of candidates(specifier)) {
    try {
      return require.resolve(candidate);
    } catch {
      // Try the next spelling.
    }
  }
  return undefined;
};

/** The configs `tsconfig` extends, nearest first, and whether `allowJs` is on along the chain. */
const configChain = (tsconfig: string) => {
  const chain: Array<string> = [];
  let allowJs: boolean | undefined;
  const visit = (path: string) => {
    const config = readTsconfig(path);
    if (Option.isNone(config)) {
      return;
    }
    const own = config.value.compilerOptions?.allowJs;
    if (allowJs === undefined && own !== undefined) {
      allowJs = own;
    }
    const extended = config.value.extends;
    const specifiers =
      extended === undefined ? [] : typeof extended === "string" ? [extended] : extended;
    for (const specifier of specifiers) {
      const target = resolveExtends(path, specifier);
      if (target !== undefined && !chain.includes(target) && target !== tsconfig) {
        chain.push(target);
        visit(target);
      }
    }
  };
  visit(tsconfig);
  return { chain, allowJs: allowJs === true };
};

/** The nearest package.json at or above `directory`. */
const nearestPackageJson = (directory: string): string | undefined => {
  for (let current = directory; ; current = dirname(current)) {
    const candidate = join(current, "package.json");
    if (existsSync(candidate)) {
      return candidate;
    }
    if (dirname(current) === current) {
      return undefined;
    }
  }
};

const utf8 = new TextEncoder();

/** What one save's events mean. */
export interface Classified {
  /** Whether anything the build or the app reads changed. */
  readonly relevant: boolean;
  /** Whether the TypeScript session must be renewed first. */
  readonly renew: boolean;
  /** Why the app must restart instead of reloading, if it must. */
  readonly restart: string | undefined;
}

/** What `classify` reads; `known` is updated with the files added or removed. */
export interface ClassifyState {
  readonly root: string;
  readonly tsconfig: string;
  /** The configs the tsconfig extends. */
  readonly chain: ReadonlyArray<string>;
  readonly entry: string;
  readonly packageJson: string | undefined;
  /** The extensions the program accepts. */
  readonly extensions: ReadonlySet<string>;
  /** Files the app loaded without a version. */
  readonly unversioned: ReadonlySet<string>;
  /** The files under the root the program can match, as last seen. */
  readonly known: Set<string>;
  /** `gratos dev --restart`. */
  readonly restartMode: boolean;
  readonly exists: (path: string) => boolean;
}

/**
 * Sorts one save's events (real paths; null for an event with no file name) into: ignored, a
 * reload, a reload on a new session, or a restart.
 * @internal
 */
export const classify = (
  events: ReadonlyArray<string | null>,
  state: ClassifyState,
): Classified => {
  let restart: string | undefined;
  let renew = false;
  let relevant = false;
  for (const path of events) {
    if (path === null) {
      relevant = true;
      renew = true;
      continue;
    }
    if (path === state.entry || path === state.packageJson || state.unversioned.has(path)) {
      restart ??= `${basename(path)} changed`;
      relevant = true;
    }
    if (path === state.tsconfig || state.chain.includes(path)) {
      renew = true;
      relevant = true;
    }
    const underRoot = path.startsWith(`${state.root}${sep}`);
    if (state.restartMode && underRoot) {
      restart ??= `${basename(path)} changed`;
      relevant = true;
    }
    if (underRoot && state.extensions.has(extname(path))) {
      relevant = true;
      // Added or removed (the event's type cannot tell): tsgo would not list the folder again.
      const exists = state.exists(path);
      if (exists !== state.known.has(path)) {
        renew = true;
        if (exists) {
          state.known.add(path);
        } else {
          state.known.delete(path);
        }
      }
    }
  }
  return { relevant, renew, restart };
};

type BuildExit = Exit.Exit<GenerateResult, GratsError>;

/** Node's file system, built once for every build. */
const runtime = ManagedRuntime.make(NodeServicesLayer);

/** The warm TypeScript sessions, one per blanking mode, and builds on them. */
class Builder {
  readonly #tsconfig: string;
  readonly #sessions = new Map<
    boolean,
    { readonly session: Session; readonly scope: Scope.Closeable }
  >();

  constructor(tsconfig: string) {
    this.#tsconfig = tsconfig;
  }

  readonly #source: SessionSource = (options) => {
    const existing = this.#sessions.get(options.blankThirdParty);
    if (existing !== undefined) {
      return Effect.succeed(existing.session);
    }
    const scope = Effect.runSync(Scope.make());
    return Scope.provide(scope)(acquireSession(options)).pipe(
      Effect.tap((session) =>
        Effect.sync(() => {
          this.#sessions.set(options.blankThirdParty, { session, scope });
        }),
      ),
    );
  };

  /** Closes every session: the next build opens new ones. */
  renew(): void {
    const open = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const { scope } of open) {
      Effect.runSync(Scope.close(scope, Exit.void));
    }
  }

  close(): void {
    this.renew();
  }

  /** Whether every open session's tsgo is still running. */
  #alive(): boolean {
    return [...this.#sessions.values()].every(({ session }) => {
      const child = tsgoProcess(session.api);
      return child === undefined || (child.exitCode === null && child.signalCode === null);
    });
  }

  #run(): Promise<BuildExit> {
    return runtime.runPromiseExit(Effect.scoped(generateOn(this.#tsconfig, this.#source)));
  }

  /** Generates on a warm session; a failure that is not the models' is retried once on a new one. */
  async build(): Promise<BuildExit> {
    if (!this.#alive()) {
      this.renew();
    }
    const reused = this.#sessions.size > 0;
    const first = await this.#run();
    if (Exit.isSuccess(first) || modelsFailed(first)) {
      return first;
    }
    this.renew();
    if (!reused) {
      return first;
    }
    const second = await this.#run();
    if (Exit.isFailure(second) && !modelsFailed(second)) {
      this.renew();
    }
    return second;
  }
}

/** Whether a build failed only because the models do not build (the session is fine). */
const modelsFailed = (exit: BuildExit): boolean => {
  if (Exit.isSuccess(exit)) {
    return false;
  }
  const error = Cause.findErrorOption(exit.cause);
  return error._tag === "Some" && error.value._tag === "DiagnosticsError";
};

const payloadOf = (exit: BuildExit): DevErrorPayload | undefined => {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }
  const error = Cause.findErrorOption(exit.cause);
  const devFailure =
    error._tag === "Some"
      ? devError(error.value)
      : unexpectedError(Cause.die(Cause.squash(exit.cause)));
  return {
    message: devFailure.message,
    diagnostics: devFailure.diagnostics,
    formatted: devFailure.formatted,
  };
};

/** The app process, and the generations it applied. */
interface App {
  readonly child: ChildProcess;
  readonly pid: number;
  ready: boolean;
  /** The generation it was sent last and has not applied yet, with its resolver. */
  waiting: { readonly generation: number; readonly done: (applied: boolean) => void } | undefined;
  reloads: number;
  exited: boolean;
  readonly exit: Promise<void>;
}

/** A running `gratos dev`. */
export interface Dev {
  /** Stops watching, stops the app (SIGTERM, then SIGKILL), and closes the TypeScript session. */
  readonly stop: () => Promise<void>;
}

/**
 * Starts `gratos dev`: the first build, then the app. The CLI stops it when it is interrupted
 * (SIGINT, SIGTERM).
 */
export const startDev = async (options: DevOptions): Promise<Dev> => {
  const limits = limitsFromEnv();
  const tsconfig = realOrSelf(resolve(options.tsconfig));
  const root = dirname(tsconfig);
  const entry = realOrSelf(resolve(options.entry));
  const packageJson = nearestPackageJson(dirname(entry));
  const builder = new Builder(tsconfig);

  let chain = configChain(tsconfig);
  const extensionsOf = () =>
    new Set(chain.allowJs ? [...TS_EXTENSIONS, ...JS_EXTENSIONS] : TS_EXTENSIONS);
  let extensions = extensionsOf();

  /** Generated outputs, from the last build. */
  let outputs = new Set<string>();
  /**
   * The bytes of each file an event named, as last handled (null: it did not exist), and of each
   * output as the supervisor wrote it. An event that changed nothing (a second event for one save,
   * the supervisor's own write) is dropped; a later edit is still seen.
   */
  const lastSeen = new Map<string, Uint8Array | null>();
  /** Files the app loaded without a version (src/devHooks.ts), as real paths. */
  const unversioned = new Set<string>();

  // The files the tsconfig can match, to tell an added or removed file from an edit.
  const known = new Set<string>();
  const walk = (directory: string): void => {
    let entries: Array<Dirent>;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of entries) {
      if (dirent.name === "node_modules" || dirent.name === ".git") {
        continue;
      }
      const path = join(directory, dirent.name);
      if (dirent.isDirectory()) {
        walk(path);
      } else if (extensions.has(extname(dirent.name))) {
        known.add(path);
      }
    }
  };
  walk(root);

  // ---- Watching --------------------------------------------------------------------------------

  const pending = new Set<string | null>();
  let timer: NodeJS.Timeout | undefined;
  let busy = false;
  let closed = false;

  const changed = (path: string | null): void => {
    if (closed) {
      return;
    }
    pending.add(path);
    clearTimeout(timer);
    timer = setTimeout(() => {
      void drain();
    }, limits.debounceMs);
  };

  const ignoredUnderRoot = (path: string): boolean =>
    path.includes(NODE_MODULES) ||
    path.endsWith(`${sep}node_modules`) ||
    path.includes(`${sep}.git${sep}`) ||
    outputs.has(path);

  const recursive = watch(
    root,
    {
      recursive: true,
      ignore: (name: string) =>
        name.split(/[\\/]/).some((part) => part === "node_modules" || part === ".git"),
    },
    (_event, name) => {
      if (name === null) {
        changed(null);
        return;
      }
      const path = join(root, name.toString());
      if (!ignoredUnderRoot(path)) {
        changed(path);
      }
    },
  );

  /** Exact files watched through their parent folder (a direct watch loses a rename save). */
  const exact = new Map<string, { readonly watcher: FSWatcher; readonly names: Set<string> }>();
  const watchExact = (path: string): void => {
    // Under the root, the recursive watch sees it, unless it is an ignored output.
    if (path.startsWith(`${root}${sep}`) && !outputs.has(path)) {
      return;
    }
    const directory = dirname(path);
    const existing = exact.get(directory);
    if (existing !== undefined) {
      existing.names.add(basename(path));
      return;
    }
    try {
      const names = new Set([basename(path)]);
      const watcher = watch(directory, (_event, name) => {
        if (name === null) {
          for (const known of names) {
            changed(join(directory, known));
          }
        } else if (names.has(name.toString())) {
          changed(join(directory, name.toString()));
        }
      });
      exact.set(directory, { watcher, names });
    } catch {
      // A folder that is gone: nothing to watch.
    }
  };
  const resetChainWatches = (): void => {
    for (const config of chain.chain) {
      watchExact(config);
    }
  };
  watchExact(entry);
  if (packageJson !== undefined) {
    watchExact(packageJson);
  }
  resetChainWatches();

  // ---- The app -----------------------------------------------------------------------------------

  let app: App | undefined;
  let generation = 0;
  /** The last generation built, sent to an app that becomes ready. */
  let latest: SupervisorMessage | undefined;

  const sendLatest = (target: App): void => {
    if (latest !== undefined && target.child.connected) {
      target.child.send(latest);
    }
  };

  const startApp = (): App => {
    const args = options.restart ? [entry] : ["--import", hooksUrl, entry];
    const child = spawn(process.execPath, args, {
      stdio: ["inherit", "inherit", "inherit", "ipc"],
      env: {
        ...process.env,
        GRATOS_DEV: "1",
        [ROOT_ENV]: realOrSelf(root),
        [EXTENSIONS_ENV]: [...extensions].join(","),
      },
    });
    const { promise: exit, resolve: exited } = Promise.withResolvers<void>();
    const started: App = {
      child,
      pid: child.pid ?? -1,
      ready: false,
      waiting: undefined,
      reloads: 0,
      exited: false,
      exit,
    };
    child.on("message", (message: unknown) => {
      if (!isAppMessage(message)) {
        return;
      }
      if (message.type === "gratos-dev:ready") {
        started.ready = true;
        sendLatest(started);
      } else if (message.type === "gratos-dev:applied") {
        if (started.waiting?.generation === message.generation) {
          const { done } = started.waiting;
          started.waiting = undefined;
          done(true);
        }
      } else {
        for (const file of message.files) {
          unversioned.add(file);
          watchExact(file);
        }
      }
    });
    child.once("exit", (code, signal) => {
      started.exited = true;
      started.waiting?.done(false);
      started.waiting = undefined;
      exited();
      if (app === started && !closed) {
        app = undefined;
        log(
          `Gratos: the app exited (${signal ?? `code ${String(code)}`}); the next save starts it.`,
        );
      }
    });
    log(`Gratos: app started (pid ${String(child.pid)}).`);
    return started;
  };

  /** Waits until `target` applies `number`, or gives up after the limit. */
  const appliedBy = (target: App, number: number): Promise<boolean> =>
    new Promise((resolveApplied) => {
      const deadline = setTimeout(() => {
        if (target.waiting?.generation === number) {
          target.waiting = undefined;
        }
        resolveApplied(false);
      }, limits.appliedTimeoutMs);
      target.waiting = {
        generation: number,
        done: (applied) => {
          clearTimeout(deadline);
          resolveApplied(applied);
        },
      };
    });

  /** Stops the app: disconnect and SIGTERM, then SIGKILL if it has not exited in time. */
  const stopApp = async (signal: NodeJS.Signals = "SIGTERM"): Promise<void> => {
    const target = app;
    app = undefined;
    if (target === undefined || target.exited) {
      return;
    }
    try {
      if (target.child.connected) {
        target.child.disconnect();
      }
      target.child.kill(signal);
    } catch {
      // Gone already.
    }
    const killer = setTimeout(() => {
      target.child.kill("SIGKILL");
    }, limits.stopTimeoutMs);
    await target.exit;
    clearTimeout(killer);
  };

  /** Starts a new app for the latest generation; tries once more if it does not apply it. */
  const restartApp = async (reason: string): Promise<boolean> => {
    await stopApp();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const started = startApp();
      app = started;
      const number = latest?.generation ?? 0;
      if (await appliedBy(started, number)) {
        if (reason !== "") {
          log(`Gratos: restarted (${reason}).`);
        }
        return true;
      }
      if (app === started) {
        await stopApp();
      }
    }
    log("Gratos: the app did not start; the next save tries again.");
    return false;
  };

  // ---- Builds ---------------------------------------------------------------------------------

  /** Builds the next generation, prints the boot step's lines, and records its outputs. */
  const buildNext = async (): Promise<{ readonly rewroteUnversioned: boolean }> => {
    const started = performance.now();
    const elapsed = () => `${Math.round(performance.now() - started)} ms`;
    const exit = await builder.build();
    generation += 1;
    const error = payloadOf(exit);
    latest =
      error === undefined
        ? { type: "gratos-dev:generation", generation }
        : { type: "gratos-dev:generation", generation, error };
    if (Exit.isSuccess(exit)) {
      for (const line of exit.value.diagnostics) {
        log(line);
      }
      outputs = new Set(exit.value.files.map((file) => realOrSelf(file.path)));
      const written = exit.value.files.filter((file) => !file.upToDate);
      let created = false;
      for (const file of written) {
        const path = realOrSelf(file.path);
        lastSeen.set(path, utf8.encode(file.content));
        if (extensions.has(extname(path)) && !known.has(path)) {
          known.add(path);
          created = true;
        }
      }
      // A new file the program can match: tsgo would not list its folder again.
      if (created) {
        builder.renew();
      }
      log(
        written.length > 0
          ? `Gratos: wrote ${written.map((file) => file.name).join(", ")} (${elapsed()}).`
          : `Gratos: the schema is up to date (${elapsed()}).`,
      );
      return {
        rewroteUnversioned: written.some((file) => unversioned.has(realOrSelf(file.path))),
      };
    }
    log(error?.formatted ?? "Gratos: the build failed.");
    log(
      `Gratos: every request answers 500 ${GRATOS_ERROR} until the next good save (${elapsed()}).`,
    );
    return { rewroteUnversioned: false };
  };

  /** Whether `path` changed since it was last handled (or written by the supervisor). */
  const changedSinceSeen = (path: string): boolean => {
    let bytes: Uint8Array | null;
    try {
      bytes = statSync(path).isFile() ? readFileSync(path) : null;
    } catch {
      bytes = null;
    }
    const seen = lastSeen.get(path);
    lastSeen.set(path, bytes);
    if (seen === undefined) {
      return true;
    }
    if (seen === null || bytes === null) {
      return seen !== bytes;
    }
    return !(seen.length === bytes.length && seen.every((byte, i) => byte === bytes[i]));
  };

  /** Handles one save's events. */
  const handle = async (paths: ReadonlyArray<string | null>): Promise<void> => {
    const savedAt = performance.now();
    const events = paths.filter((path) => path === null || changedSinceSeen(path));
    if (events.length === 0) {
      return;
    }
    const classified = classify(events, {
      root,
      tsconfig,
      chain: chain.chain,
      entry,
      packageJson,
      extensions,
      unversioned,
      known,
      restartMode: options.restart,
      exists: existsSync,
    });
    if (!classified.relevant) {
      return;
    }
    const { renew } = classified;
    let restart = classified.restart;
    if (renew) {
      builder.renew();
      chain = configChain(tsconfig);
      extensions = extensionsOf();
      resetChainWatches();
    }
    const { rewroteUnversioned } = await buildNext();
    if (options.restart) {
      restart ??= "--restart";
    }
    if (rewroteUnversioned) {
      restart ??= "a generated file the app loaded once was rewritten";
    }
    if (app === undefined) {
      restart ??= "the app was not running";
    } else if (app.reloads >= limits.maxReloads) {
      restart ??= `${String(limits.maxReloads)} reloads`;
    }
    if (restart !== undefined || app === undefined || latest === undefined) {
      await restartApp(restart ?? "");
      return;
    }
    const target = app;
    target.reloads += 1;
    const applied = appliedBy(target, latest.generation);
    sendLatest(target);
    if (await applied) {
      log(
        `Gratos: reloaded (generation ${String(latest.generation)}, ${String(Math.round(performance.now() - savedAt))} ms).`,
      );
    } else if (app === target) {
      await restartApp(`the app did not apply generation ${String(latest.generation)} in time`);
    }
  };

  const drain = async (): Promise<void> => {
    if (busy || closed) {
      return;
    }
    busy = true;
    try {
      while (pending.size > 0 && !closed) {
        const paths = [...pending];
        pending.clear();
        await handle(paths);
      }
    } finally {
      busy = false;
    }
  };

  // ---- Start and stop -------------------------------------------------------------------------

  busy = true;
  await buildNext();
  await restartApp("");
  busy = false;
  if (pending.size > 0) {
    void drain();
  }

  return {
    stop: async () => {
      if (closed) {
        return;
      }
      closed = true;
      clearTimeout(timer);
      recursive.close();
      for (const { watcher } of exact.values()) {
        watcher.close();
      }
      try {
        await stopApp();
      } finally {
        builder.close();
        await runtime.dispose();
      }
    },
  };
};
