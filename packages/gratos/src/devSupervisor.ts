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
// The session is renewed when the set of files the tsconfig matches changes (tsgo 7.0 did not list
// a folder again; 7.1 does, and the renewal stays as a precaution), when the tsconfig or a config
// it extends changes, when tsgo has exited, and once after a build on a reused session fails with
// anything but the models' diagnostics.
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
  /** One watch per folder instead of a recursive one: Linux's way, which a test can force. */
  readonly folderWatches: boolean;
}

const DEFAULT_LIMITS: Limits = {
  debounceMs: 10,
  appliedTimeoutMs: 30_000,
  maxReloads: 200,
  stopTimeoutMs: 5000,
  folderWatches: process.platform === "linux",
};

/** GRATOS_DEV_TEST_LIMITS: any of the limits, as JSON. */
const LimitsJson = Schema.Struct({
  debounceMs: Schema.optional(Schema.Number),
  appliedTimeoutMs: Schema.optional(Schema.Number),
  maxReloads: Schema.optional(Schema.Number),
  stopTimeoutMs: Schema.optional(Schema.Number),
  folderWatches: Schema.optional(Schema.Boolean),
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
  compilerOptions: Schema.optional(
    Schema.Struct({
      allowJs: Schema.optional(Schema.Boolean),
      checkJs: Schema.optional(Schema.Boolean),
    }),
  ),
});

/** A package's `tsconfig` field, which an `extends` of the package's name reads. */
const PackageTsconfig = Schema.Struct({ tsconfig: Schema.optional(Schema.String) });
type TsconfigJson = typeof TsconfigJson.Type;

/** A tsconfig's fields, or None when it cannot be read or does not have their shape. */
const readTsconfig = (path: string): Option.Option<TsconfigJson> => {
  try {
    return isFile(path)
      ? Schema.decodeUnknownOption(TsconfigJson)(parseJsonc(readFileSync(path, "utf8")))
      : Option.none();
  } catch {
    return Option.none();
  }
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** A regular file: never a folder, a named pipe or a device, which reading could block on. */
const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** The spellings TypeScript tries for an `extends` entry. */
const candidates = (base: string) => [base, `${base}.json`, join(base, "tsconfig.json")];

/**
 * Where a tsconfig's `extends` entry points, as TypeScript resolves it, or, when it points
 * nowhere yet, the files that would resolve it (a relative one only), to watch for it.
 */
const resolveExtends = (
  from: string,
  specifier: string,
): { readonly target: string } | { readonly missing: ReadonlyArray<string> } => {
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const spellings = candidates(resolve(dirname(from), specifier));
    const target = spellings.find((candidate) => isFile(candidate));
    return target === undefined ? { missing: spellings } : { target };
  }
  // A package's name alone: its `tsconfig` field, else its tsconfig.json, as TypeScript reads
  // them (not its `main`, which require.resolve would take).
  const packageName = specifier.startsWith("@")
    ? specifier.split("/").slice(0, 2).join("/")
    : (specifier.split("/")[0] ?? specifier);
  if (specifier === packageName) {
    // Its `exports` first, when they lead to a JSON file, as TypeScript resolves them.
    try {
      const exported = createRequire(from).resolve(specifier);
      if (exported.endsWith(".json")) {
        return { target: exported };
      }
    } catch {
      // No export for it: its fields then.
    }
    for (let directory = dirname(from); ; directory = dirname(directory)) {
      const manifest = join(directory, "node_modules", packageName, "package.json");
      if (isFile(manifest)) {
        const field = Option.flatMapNullishOr(
          Schema.decodeUnknownOption(PackageTsconfig)(parseJsonc(readFileSync(manifest, "utf8"))),
          (decoded) => decoded.tsconfig,
        );
        const spellings = candidates(
          join(
            dirname(manifest),
            Option.getOrElse(field, () => "tsconfig.json"),
          ),
        );
        const found = spellings.find((candidate) => isFile(candidate));
        // Deleted: the files it would be stay watched, so restoring it is seen.
        return found === undefined ? { missing: spellings } : { target: found };
      }
      if (dirname(directory) === directory) {
        break;
      }
    }
  }
  const require = createRequire(from);
  for (const candidate of candidates(specifier)) {
    try {
      return { target: require.resolve(candidate) };
    } catch {
      // Try the next spelling.
    }
  }
  return { missing: [] };
};

/** The JavaScript options a config sets, after what it extends. */
interface JsOptions {
  readonly allowJs?: boolean | undefined;
  readonly checkJs?: boolean | undefined;
}

/** A tsconfig's `extends` chain, and its effective `allowJs`. */
export interface ConfigChain {
  /** The configs it extends, nearest first, each once. */
  readonly chain: ReadonlyArray<string>;
  /** The files an `extends` entry that resolves to nothing yet would resolve to. */
  readonly missing: ReadonlyArray<string>;
  readonly allowJs: boolean;
}

/**
 * The configs `tsconfig` extends, nearest first, and whether `allowJs` is on, as TypeScript
 * decides it: a config's own value, else the value of the last entry of its `extends` that sets
 * one (a later entry overrides an earlier one). A config extended twice (a diamond) gives each
 * branch its value; only a cycle stops the walk.
 * @internal
 */
export const configChain = (tsconfig: string): ConfigChain => {
  const chain: Array<string> = [];
  const missing: Array<string> = [];
  /** A config's allowJs and checkJs after its `extends`, each as TypeScript merges it. */
  const optionsOf = (path: string, visiting: ReadonlySet<string>): JsOptions => {
    const config = readTsconfig(path);
    if (Option.isNone(config)) {
      return {};
    }
    const extended = config.value.extends;
    const specifiers =
      extended === undefined ? [] : typeof extended === "string" ? [extended] : extended;
    let inherited: JsOptions = {};
    for (const specifier of specifiers) {
      const resolved = resolveExtends(path, specifier);
      if (!("target" in resolved)) {
        missing.push(...resolved.missing.filter((file) => !missing.includes(file)));
        continue;
      }
      const { target } = resolved;
      if (visiting.has(target)) {
        continue;
      }
      if (!chain.includes(target)) {
        chain.push(target);
      }
      const options = optionsOf(target, new Set([...visiting, target]));
      inherited = {
        allowJs: options.allowJs ?? inherited.allowJs,
        checkJs: options.checkJs ?? inherited.checkJs,
      };
    }
    return {
      allowJs: config.value.compilerOptions?.allowJs ?? inherited.allowJs,
      checkJs: config.value.compilerOptions?.checkJs ?? inherited.checkJs,
    };
  };
  const merged = optionsOf(tsconfig, new Set([tsconfig]));
  // TypeScript's own default: allowJs follows checkJs when it is not set.
  const allowJs = merged.allowJs ?? merged.checkJs;
  return { chain, missing, allowJs: allowJs === true };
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
      // The watcher could not name the file: it may be one a reload cannot reach.
      relevant = true;
      renew = true;
      restart ??= "a change the watcher could not name";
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
      // Added or removed (the event's type cannot tell): renew, as tsgo 7.0 did not list the folder
      // again (7.1 does; the renewal stays as a precaution).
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

/** Each known file's inode, size and modification time: a folder swapped for another shows. */
const stampsOf = (files: ReadonlySet<string>): Map<string, string> => {
  const stamps = new Map<string, string>();
  for (const file of files) {
    try {
      const info = statSync(file);
      stamps.set(file, `${String(info.ino)}:${String(info.size)}:${String(info.mtimeMs)}`);
    } catch {
      // Gone since the walk.
    }
  }
  return stamps;
};

/** A `gratos dev`, watching from the moment it is created. */
export interface Dev {
  /** The first build, then the app; it gives up when `stop` is called meanwhile. */
  readonly boot: () => Promise<void>;
  /**
   * Stops watching, stops the app (SIGTERM, then SIGKILL), waits for every app being stopped,
   * and closes the TypeScript session. No app starts after it is called.
   */
  readonly stop: () => Promise<void>;
}

/**
 * Creates `gratos dev`. The CLI calls `boot`, and `stop` when it is interrupted (SIGINT,
 * SIGTERM), whether or not the boot has finished.
 */
export const createDev = (options: DevOptions): Dev => {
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
   * What each path an event named was when last handled: a file's bytes, a folder, or missing; and
   * each output's bytes as the supervisor wrote them. An event that changed nothing (a second
   * event for one save, the supervisor's own write) is dropped; a later edit is still seen.
   */
  const lastSeen = new Map<string, Uint8Array | "folder" | "other" | "missing">();
  /** Files the app loaded without a version (src/devHooks.ts), as real paths. */
  const unversioned = new Set<string>();

  /** The files under `directory` the program can match. */
  const walk = (directory: string, into = new Set<string>()): Set<string> => {
    let entries: Array<Dirent>;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return into;
    }
    for (const dirent of entries) {
      if (dirent.name === "node_modules" || dirent.name === ".git") {
        continue;
      }
      const path = join(directory, dirent.name);
      if (dirent.isDirectory()) {
        walk(path, into);
      } else if (dirent.isFile() && extensions.has(extname(dirent.name))) {
        into.add(path);
      }
    }
    return into;
  };
  // The files the tsconfig can match, to tell an added or removed file from an edit.
  let known = walk(root);
  let stamps = stampsOf(known);
  /** The files a reload cannot reach: the entry, the package.json, the configs, those loaded once. */
  const onceFiles = (): Set<string> =>
    new Set([
      entry,
      ...(packageJson === undefined ? [] : [packageJson]),
      tsconfig,
      ...chain.chain,
      ...chain.missing,
      ...unversioned,
    ]);
  const onceStamps = stampsOf(onceFiles());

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

  // On macOS and Windows, one recursive watch. On Linux, Node implements a recursive watch with a
  // watch per folder, and reports nothing when a known folder is replaced by another with the
  // same file names (its watch stays on the folder moved away). The supervisor watches each
  // folder itself there, reopening a folder's watch when the folder is a new one (another inode).
  const recursive = limits.folderWatches
    ? undefined
    : watch(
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
  const folderWatchers = new Map<string, { readonly watcher: FSWatcher; readonly ino: number }>();
  /** Every folder under the root, but node_modules and .git. */
  const foldersUnder = (directory: string, into: Map<string, number>): Map<string, number> => {
    let entries: Array<Dirent>;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
      into.set(directory, statSync(directory).ino);
    } catch {
      return into;
    }
    for (const dirent of entries) {
      if (dirent.isDirectory() && dirent.name !== "node_modules" && dirent.name !== ".git") {
        foldersUnder(join(directory, dirent.name), into);
      }
    }
    return into;
  };
  /** One watch per folder under the root (folderWatches only), each on the folder there now. */
  const syncFolderWatches = (): void => {
    if (!limits.folderWatches || closed) {
      return;
    }
    const folders = foldersUnder(root, new Map());
    for (const [folder, watched] of folderWatchers) {
      if (folders.get(folder) !== watched.ino) {
        watched.watcher.close();
        folderWatchers.delete(folder);
      }
    }
    for (const [folder, ino] of folders) {
      if (folderWatchers.has(folder)) {
        continue;
      }
      try {
        const watcher = watch(folder, (_event, name) => {
          if (name === null) {
            // Nothing says what changed: as with the recursive watch.
            changed(null);
          } else if (!ignoredUnderRoot(join(folder, name.toString()))) {
            changed(join(folder, name.toString()));
          }
          // A folder added, removed or swapped: watch the folders there now.
          syncFolderWatches();
        });
        folderWatchers.set(folder, { watcher, ino });
      } catch {
        // Gone already.
      }
    }
  };
  syncFolderWatches();

  /** Exact files watched through their parent folder (a direct watch loses a rename save). */
  const exact = new Map<string, { readonly watcher: FSWatcher; readonly names: Set<string> }>();
  /** Whether `path` needs its own watch: the recursive one does not see it. */
  const needsExact = (path: string): boolean =>
    !path.startsWith(`${root}${sep}`) || ignoredUnderRoot(path);
  /**
   * Watches exactly the files named by the entry, the package.json, the configs the tsconfig
   * extends, and the files the app loaded without a version, where the recursive watch does not
   * see them; stops watching the others (a config no longer extended, say).
   */
  /**
   * Files whose folder does not exist yet (a config restored with its folder), by the nearest
   * folder that does: any event there syncs the watches again and checks those files.
   */
  const waiting = new Map<string, { readonly watcher: FSWatcher; readonly targets: Set<string> }>();
  const syncExact = (): void => {
    // After stop(): a late report from the app opens nothing.
    if (closed) {
      return;
    }
    const wanted = new Map<string, Set<string>>();
    const files = [entry, ...(packageJson === undefined ? [] : [packageJson])];
    for (const path of [...files, ...chain.chain, ...chain.missing, ...unversioned]) {
      if (needsExact(path)) {
        const names = wanted.get(dirname(path)) ?? new Set<string>();
        names.add(basename(path));
        wanted.set(dirname(path), names);
      }
    }
    for (const { watcher } of waiting.values()) {
      watcher.close();
    }
    waiting.clear();
    for (const [directory, names] of wanted) {
      if (isDirectory(directory)) {
        continue;
      }
      wanted.delete(directory);
      let ancestor = dirname(directory);
      while (!isDirectory(ancestor) && dirname(ancestor) !== ancestor) {
        ancestor = dirname(ancestor);
      }
      const targets = [...names].map((name) => join(directory, name));
      const existing = waiting.get(ancestor);
      if (existing !== undefined) {
        for (const target of targets) {
          existing.targets.add(target);
        }
        continue;
      }
      try {
        const pending = new Set(targets);
        const watcher = watch(ancestor, () => {
          syncExact();
          for (const target of pending) {
            changed(target);
          }
        });
        waiting.set(ancestor, { watcher, targets: pending });
      } catch {
        // Nothing to watch from.
      }
    }
    for (const [directory, watched] of exact) {
      if (!wanted.has(directory)) {
        watched.watcher.close();
        exact.delete(directory);
      }
    }
    for (const [directory, names] of wanted) {
      const existing = exact.get(directory);
      if (existing !== undefined) {
        existing.names.clear();
        for (const name of names) {
          existing.names.add(name);
        }
        continue;
      }
      try {
        const watcher = watch(directory, (_event, name) => {
          if (name === null) {
            for (const file of names) {
              changed(join(directory, file));
            }
          } else if (names.has(name.toString())) {
            changed(join(directory, name.toString()));
          }
        });
        exact.set(directory, { watcher, names });
      } catch {
        // A folder that is gone: nothing to watch.
      }
    }
  };
  syncExact();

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
        }
        for (const [file, stamp] of stampsOf(new Set(message.files))) {
          onceStamps.set(file, stamp);
        }
        syncExact();
      }
    });
    /** The app is gone, or never started; once, whichever event says so first. */
    const ended = (why: string): void => {
      if (started.exited) {
        return;
      }
      started.exited = true;
      started.waiting?.done(false);
      started.waiting = undefined;
      exited();
      if (app === started && !closed) {
        app = undefined;
        log(`Gratos: the app exited (${why}); the next save starts it.`);
      }
    };
    child.once("exit", (code, signal) => {
      ended(signal ?? `code ${String(code)}`);
    });
    // A process that could not start (no pid) emits no "exit". Another error, a failed IPC send
    // say, comes from a process still running: it is logged, and stopping it still ends in SIGKILL.
    child.on("error", (error) => {
      if (child.pid === undefined) {
        ended(error.message);
      } else {
        log(`Gratos: the app's process reported an error: ${error.message}`);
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

  /** The apps being stopped: a shutdown waits for every one, its SIGKILL included. */
  const stopping = new Set<Promise<void>>();

  /** Stops the app: disconnect and SIGTERM, then SIGKILL if it has not exited in time. */
  const stopApp = (): Promise<void> => {
    const target = app;
    app = undefined;
    if (target === undefined || target.exited) {
      return Promise.resolve();
    }
    const stop = (async () => {
      try {
        if (target.child.connected) {
          target.child.disconnect();
        }
        target.child.kill("SIGTERM");
      } catch {
        // Gone already.
      }
      const killer = setTimeout(() => {
        target.child.kill("SIGKILL");
      }, limits.stopTimeoutMs);
      await target.exit;
      clearTimeout(killer);
    })();
    stopping.add(stop);
    void stop.finally(() => stopping.delete(stop));
    return stop;
  };

  /** Starts a new app for the latest generation; tries once more if it does not apply it. */
  const restartApp = async (reason: string): Promise<boolean> => {
    await stopApp();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // A shutdown has begun: no new app.
      if (closed) {
        return false;
      }
      const started = startApp();
      app = started;
      const number = latest?.generation ?? 0;
      const applied = await appliedBy(started, number);
      if (closed) {
        return false;
      }
      if (applied) {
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
      // An output the app loaded without a version, ignored by the recursive watch.
      syncExact();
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
      // A new file the program can match: renew, as tsgo 7.0 did not list its folder again (7.1
      // does; the renewal stays as a precaution).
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
    let now: Uint8Array | "folder" | "other" | "missing";
    try {
      const info = statSync(path);
      // Only a regular file is read: opening a named pipe would wait for a writer.
      now = info.isDirectory() ? "folder" : info.isFile() ? readFileSync(path) : "other";
    } catch {
      now = "missing";
    }
    const seen = lastSeen.get(path);
    lastSeen.set(path, now);
    // A folder is always passed on: its files' stamps tell whether it changed (one swapped for
    // another is a folder before and after).
    if (seen === undefined || now === "folder") {
      return true;
    }
    if (typeof seen === "string" || typeof now === "string") {
      return seen !== now;
    }
    return !(seen.length === now.length && seen.every((byte, i) => byte === now[i]));
  };

  /** Handles one save's events. */
  const handle = async (paths: ReadonlyArray<string | null>): Promise<void> => {
    const savedAt = performance.now();
    const events = paths.filter((path) => path === null || changedSinceSeen(path));
    if (events.length === 0) {
      return;
    }
    // A folder moved in or out, or removed: the files the program can match are counted again.
    let membershipChanged = false;
    const isFolderEvent = (path: string) =>
      !extensions.has(extname(path)) &&
      (isDirectory(path) || [...known].some((file) => file.startsWith(`${path}${sep}`)));
    const folders = events.filter(
      (path): path is string =>
        path !== null && path.startsWith(`${root}${sep}`) && isFolderEvent(path),
    );
    let folderRestart: string | undefined;
    let folderChanged = false;
    if (folders.length > 0) {
      // A folder event also comes with an ordinary save (its parent's): only a change of the
      // files' names (a new session), or of a file under it the event did not name (a folder
      // swapped for another with the same names), counts.
      const fresh = walk(root);
      const freshStamps = stampsOf(fresh);
      membershipChanged = fresh.size !== known.size || [...fresh].some((file) => !known.has(file));
      const under = (file: string) => folders.some((folder) => file.startsWith(`${folder}${sep}`));
      folderChanged =
        membershipChanged ||
        [...freshStamps].some(([file, stamp]) => under(file) && stamps.get(file) !== stamp);
      known = fresh;
      // Only this batch's folders: another folder's change is judged by its own batch.
      for (const file of stamps.keys()) {
        if (under(file) && !freshStamps.has(file)) {
          stamps.delete(file);
        }
      }
      for (const [file, stamp] of freshStamps) {
        if (under(file) || !stamps.has(file)) {
          stamps.set(file, stamp);
        }
      }
      // A file a reload cannot reach (one the app loaded once, a config), swapped with its
      // folder: no event names it, its stamp tells.
      const configs = new Set([tsconfig, ...chain.chain, ...chain.missing]);
      const now = stampsOf(new Set([...onceFiles()].filter(under)));
      const swapped = [...onceFiles()].filter(
        (file) => under(file) && now.get(file) !== onceStamps.get(file),
      );
      if (swapped.some((file) => configs.has(file))) {
        membershipChanged = true;
        folderChanged = true;
      }
      const loadedOnce = swapped.find((file) => !configs.has(file));
      if (loadedOnce !== undefined) {
        folderRestart = `${basename(loadedOnce)} changed`;
        folderChanged = true;
      }
    } else {
      // The files the events named: their new stamps.
      for (const [file, stamp] of stampsOf(
        new Set(events.filter((path): path is string => path !== null && known.has(path))),
      )) {
        stamps.set(file, stamp);
      }
    }
    // Each file's baseline moves only in the batch that judged it: one the events named, one under
    // a folder judged here, or one not seen yet. Another batch must not hide a swap.
    const judged = [...onceFiles()].filter(
      (file) =>
        events.includes(file) ||
        folders.some((folder) => file.startsWith(`${folder}${sep}`)) ||
        !onceStamps.has(file),
    );
    const judgedStamps = stampsOf(new Set(judged));
    for (const file of judged) {
      const stamp = judgedStamps.get(file);
      if (stamp === undefined) {
        onceStamps.delete(file);
      } else {
        onceStamps.set(file, stamp);
      }
    }
    const classified = classify(events, {
      root,
      tsconfig,
      // A config extended but missing counts too: restoring it changes the options.
      chain: [...chain.chain, ...chain.missing],
      entry,
      packageJson,
      extensions,
      unversioned,
      known,
      restartMode: options.restart,
      exists: existsSync,
    });
    if (!classified.relevant && !folderChanged) {
      return;
    }
    const renew = classified.renew || membershipChanged;
    let restart = classified.restart ?? folderRestart;
    if (renew) {
      builder.renew();
      chain = configChain(tsconfig);
      const before = [...extensions].join(",");
      extensions = extensionsOf();
      if ([...extensions].join(",") !== before) {
        // The app's hooks took the extensions when it started.
        restart ??= "the program's extensions changed";
        known = walk(root);
        stamps = stampsOf(known);
      }
      syncExact();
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

  return {
    boot: async () => {
      busy = true;
      try {
        await buildNext();
        if (!closed) {
          await restartApp("");
        }
      } finally {
        busy = false;
      }
      if (pending.size > 0) {
        void drain();
      }
    },
    stop: async () => {
      if (closed) {
        return;
      }
      closed = true;
      clearTimeout(timer);
      recursive?.close();
      for (const { watcher } of folderWatchers.values()) {
        watcher.close();
      }
      for (const { watcher } of [...exact.values(), ...waiting.values()]) {
        watcher.close();
      }
      try {
        await stopApp();
        await Promise.all(stopping);
      } finally {
        builder.close();
        await runtime.dispose();
      }
    },
  };
};
