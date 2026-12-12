// The install test (docs/plan.html F7): the packed tarballs, installed with npm into a new
// project outside the workspace, and run there. It is not part of `pnpm check`; CI's pack-check
// jobs run it on the tarballs that
//
//   pnpm --filter "./packages/*" pack --pack-destination <dir>
//
// writes, and `pnpm run release` runs it on the ones that
//
//   changeset pack --out-dir <dir>
//
// writes, which are the ones `changeset publish --from-pack-dir <dir>` then publishes:
//
//   node scripts/install-test.ts <dir> --peers min|newest|core [--keep]
//
// A <dir> that holds a publish-plan.json is a `changeset pack` output (scripts/publish-plan.ts):
// the test takes the tarballs that plan publishes, each checked against its own plan entry, and
// passes with nothing to test when the plan publishes nothing (every version is already on the
// registry). A plan can publish one package only: after a release that npm accepted for one
// package and not the other, the next pack plans only the one still missing. The test then
// installs that tarball beside the other package at its exact workspace version, from the
// registry, which is what an app installing the release will get. Any other <dir> holds the two
// tarballs.
//
// --peers picks what the project installs beside the packages:
//   min     both packages, and each peer at the catalog's pin, the minimum its range allows
//   newest  both packages, and each peer at the newest version its range allows
//   core    gratos-server and graphql only: no effect, no graphql-jit, no typescript
//
// It first inspects the tarballs (their manifests, their contents, llm-docs/gratos), then
// runs the CLI, tsc, the server and its entries, and the dev boot step in the project, recording
// every module each process loads. It uses only Node's built-ins, plus npm and the project's own
// tsc. The project is deleted unless the test fails or --keep is passed.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  COMPILER,
  isArray,
  isRecord,
  manifestOf,
  parseJson,
  readPackDir,
  readTarball,
  recordAt,
  SERVER,
  stringAt,
} from "./publish-plan.ts";
import type { Json, PackedRelease } from "./publish-plan.ts";

const root = join(import.meta.dirname, "..");

/** Each package's directory in the workspace. */
const PACKAGE_DIRS = new Map([
  [COMPILER, join(root, "packages", "gratos")],
  [SERVER, join(root, "packages", "gratos-server")],
]);

/** The peers the project installs in `min` and `newest`: every peer of either package. */
const PEERS = ["effect", "@effect/platform-node", "graphql", "graphql-jit"] as const;

const MODES = ["min", "newest", "core"] as const;
type Mode = (typeof MODES)[number];

const isMode = (value: string): value is Mode => MODES.some((mode) => mode === value);

const log = (line: string): void => {
  process.stdout.write(`install-test: ${line}\n`);
};

const failures: Array<string> = [];

/**
 * Records an expectation; a failed one does not stop the test, so one run reports every failure.
 * `detail` (a process's output, the offending files) is printed only on failure.
 */
const expect = (ok: boolean, message: string, detail = ""): void => {
  if (ok) {
    log(`ok   ${message}`);
    return;
  }
  log(`FAIL ${message}`);
  if (detail.trim() !== "") {
    process.stdout.write(`${detail.trim()}\n`);
  }
  failures.push(message);
};

const stop = (message: string): never => {
  process.stderr.write(`install-test: ${message}\n`);
  process.exit(1);
};

// ---------------------------------------------------------------------------------------------
// The tarballs.

/** Every file below `dir`, by path relative to it with `/` separators. */
const walk = (dir: string, prefix = ""): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? walk(join(dir, entry.name), path) : [path];
  });

/** Every string an `exports` (or `imports`) value can resolve to, with its condition. */
const targetsOf = (value: Json, condition = "default"): ReadonlyArray<[string, string]> => {
  if (typeof value === "string") {
    return [[condition, value]];
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, inner]) =>
      targetsOf(inner, key.startsWith(".") || key.startsWith("#") ? condition : key),
    );
  }
  return [];
};

interface Packed {
  readonly name: string;
  readonly file: string;
  readonly manifest: Json;
  readonly files: ReadonlyMap<string, Buffer>;
}

const CARET_RANGE = /^\^(\d+\.\d+\.\d+)$/;

/** Each package's peers, and whether each one is optional. */
const EXPECTED_PEERS = new Map([
  ["gratos", { effect: false, "@effect/platform-node": false, graphql: false }],
  ["gratos-server", { graphql: false, effect: true, "graphql-jit": true }],
]);

/** The catalog's exact pin of `name`, from pnpm-workspace.yaml. */
const catalogVersion = (name: string): string => {
  const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const version = new RegExp(`^  "?${escaped}"?: (\\S+)$`, "m").exec(workspace)?.[1];
  return version ?? stop(`${name} has no catalog: entry in pnpm-workspace.yaml`);
};

const inspect = (packed: Packed): void => {
  const { name, manifest, files } = packed;
  const text = files.get("package.json")?.toString("utf8") ?? "";
  expect(text !== "", `${name}: the tarball has a package.json`);
  expect(
    !text.includes("catalog:") && !text.includes("workspace:"),
    `${name}: the manifest has no catalog: or workspace: specifier`,
  );
  expect(
    !isRecord(manifest) || !Object.hasOwn(manifest, "private"),
    `${name}: the manifest has no private field`,
  );

  const peers = Object.entries(recordAt(manifest, "peerDependencies"));
  // Exactly the peers each package declares, and which of them are optional: a dropped peer
  // would pass the checks below, since the fixture installs it anyway.
  const expectedPeers = EXPECTED_PEERS.get(name) ?? {};
  expect(
    JSON.stringify(peers.map(([peer]) => peer).toSorted()) ===
      JSON.stringify(Object.keys(expectedPeers).toSorted()),
    `${name}: the peers are exactly ${Object.keys(expectedPeers).join(", ")}`,
    JSON.stringify(peers.map(([peer]) => peer)),
  );
  const meta = recordAt(manifest, "peerDependenciesMeta");
  for (const [peer, optional] of Object.entries(expectedPeers)) {
    const flag = isRecord(meta[peer]) ? meta[peer]["optional"] === true : false;
    expect(flag === optional, `${name}: the peer ${peer} is ${optional ? "optional" : "required"}`);
  }
  for (const [peer, range] of peers) {
    const minimum = typeof range === "string" ? CARET_RANGE.exec(range)?.[1] : undefined;
    expect(minimum !== undefined, `${name}: the peer ${peer} is a caret range (${String(range)})`);
    if (minimum !== undefined) {
      expect(
        minimum === catalogVersion(peer),
        `${name}: the peer ${peer}'s minimum ${minimum} is the catalog's pin, which --peers min installs`,
      );
    }
  }

  const inDist = (target: string) =>
    target.startsWith("./dist/") && files.has(posix.normalize(target));
  for (const [condition, target] of targetsOf(recordAt(manifest, "exports"))) {
    expect(inDist(target), `${name}: exports (${condition}) ${target} is in the tarball's dist/`);
  }
  expect(
    targetsOf(recordAt(manifest, "exports")).some(([condition]) => condition === "types"),
    `${name}: exports declare types`,
  );
  for (const [, target] of targetsOf(recordAt(manifest, "imports"))) {
    expect(inDist(target), `${name}: imports ${target} is in the tarball's dist/`);
  }
  for (const [bin, target] of Object.entries(recordAt(manifest, "bin"))) {
    expect(
      typeof target === "string" && inDist(target),
      `${name}: bin ${bin} (${String(target)}) is in the tarball's dist/`,
    );
  }

  const listed = (() => {
    const field = isRecord(manifest) ? manifest["files"] : undefined;
    return Array.isArray(field) ? field.filter((entry) => typeof entry === "string") : [];
  })();
  const covered = (path: string) =>
    path === "package.json" ||
    listed.some((entry) => path === entry || path.startsWith(`${entry}/`));
  const stray = [...files.keys()].filter((path) => !covered(path));
  expect(stray.length === 0, `${name}: only the files entries are packed`, stray.join("\n"));
  for (const entry of listed) {
    expect(
      [...files.keys()].some((path) => path === entry || path.startsWith(`${entry}/`)),
      `${name}: the files entry ${entry} is packed`,
    );
  }
};

const inspectCompiler = (packed: Packed): void => {
  const { name, manifest, files } = packed;
  expect(
    stringAt(recordAt(manifest, "imports"), "#typescript") === "./dist/ts/index.js",
    `${name}: imports["#typescript"] is ./dist/ts/index.js`,
  );
  for (const declaration of ["dist/index.d.ts", "dist/devApi.d.ts", "dist/compiler/Types.d.ts"]) {
    expect(files.has(declaration), `${name}: ${declaration} is packed`);
  }
  const declarations = [...files.keys()].filter((path) => path.endsWith(".d.ts"));
  expect(
    declarations.length === 3,
    `${name}: no other declaration is packed`,
    declarations.join("\n"),
  );
  // What an editor shows a user (docs/plan.html, "Gratos names"): the published types and their
  // hover text name Gratos, never Grats.
  for (const declaration of declarations) {
    const text = files.get(declaration)?.toString("utf8") ?? "";
    const lines = text.split("\n").filter((line) => /grats/i.test(line));
    expect(lines.length === 0, `${name}: ${declaration} never says grats`, lines.join("\n"));
  }
  const cli = files.get("dist/cli.js")?.toString("utf8") ?? "";
  expect(
    cli.includes('from "../package.json"') &&
      posix.join(posix.dirname("dist/cli.js"), "../package.json") === "package.json",
    `${name}: dist/cli.js reads ../package.json, the manifest at the package root`,
  );
  expect(
    [...files.keys()].every(
      (path) => !path.startsWith("dist/") || !path.endsWith(".ts") || path.endsWith(".d.ts"),
    ),
    `${name}: dist/ holds no TypeScript source`,
  );
  expect(!files.has("dist/ts/ts5.js"), `${name}: the TypeScript 5.9.2 facade is not packed`);
  // gratos/compile is workspace-only (src/compileApi.ts): the docs site bundles it from source.
  // Match the workspace entry modules without mistaking dist/compiler/ for an entry.
  const compileFiles = [...files.keys()].filter(
    (path) => path.startsWith("dist/compile") && !path.startsWith("dist/compiler/"),
  );
  expect(
    compileFiles.length === 0,
    `${name}: gratos/compile is not packed`,
    compileFiles.join("\n"),
  );
  const compileExports = Object.keys(recordAt(manifest, "exports")).filter((key) =>
    key.startsWith("./compile"),
  );
  expect(
    compileExports.length === 0,
    `${name}: package.json exports no ./compile entry`,
    compileExports.join("\n"),
  );

  const docs = join(root, "packages", "gratos", "llm-docs");
  const repoDocs = walk(docs).toSorted();
  const packedDocs = [...files.keys()]
    .flatMap((path) => (path.startsWith("llm-docs/") ? [path.slice("llm-docs/".length)] : []))
    .toSorted();
  expect(
    JSON.stringify(repoDocs) === JSON.stringify(packedDocs),
    `${name}: llm-docs holds the repo's ${repoDocs.length} files, no more`,
  );
  const differing = repoDocs.filter(
    (path) => !files.get(`llm-docs/${path}`)?.equals(readFileSync(join(docs, path))),
  );
  expect(
    differing.length === 0,
    `${name}: llm-docs is byte-identical to the repo's`,
    differing.join("\n"),
  );
};

// ---------------------------------------------------------------------------------------------
// The project.

/** The environment of every process the test starts: the caller's, minus what would steer it. */
const cleanEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.toLowerCase().startsWith("npm_") &&
        !["NODE_OPTIONS", "GRATOS_DEV", "INIT_CWD", "PNPM_HOME"].includes(key),
    ),
  );

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const run = (cwd: string, command: string, args: ReadonlyArray<string>, env = {}): Run => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...cleanEnv(), ...env },
    timeout: 600_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

const show = (result: Run): string =>
  [result.stdout.trim(), result.stderr.trim()].filter((part) => part !== "").join("\n");

/** The preload that records the URL of every module a process resolves, one file per process. */
const RECORDER = `import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";

const urls = new Set();
registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const result = nextResolve(specifier, context);
    urls.add(result.url);
    return result;
  },
});
process.on("exit", () => {
  const dir = process.env.GRATOS_RECORD_DIR;
  if (dir !== undefined) {
    writeFileSync(join(dir, String(process.pid) + ".json"), JSON.stringify([...urls]));
  }
});
`;

const TSCONFIG = {
  compilerOptions: {
    target: "esnext",
    lib: ["esnext"],
    module: "nodenext",
    moduleResolution: "nodenext",
    types: ["node"],
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    allowImportingTsExtensions: true,
    verbatimModuleSyntax: true,
    erasableSyntaxOnly: true,
  },
  include: ["src/**/*.ts"],
  gratos: {
    graphqlSchema: "./src/generated/schema.graphql",
    tsSchema: "./src/generated/schema.ts",
    importModuleSpecifierEnding: ".ts",
  },
};

const MODELS = `import type { Float, GqlInfo, ID, Int } from "gratos";
import { Effect } from "effect";

/** @gqlType */
export class Item {
  /** @gqlField */
  readonly id: ID;
  /** @gqlField */
  readonly count: Int;
  /** @gqlField */
  readonly price: Float;

  constructor(id: ID, count: Int, price: Float) {
    this.id = id;
    this.count = count;
    this.price = price;
  }
}

/** @gqlQueryField */
export function item(): Item {
  return new Item("1", 2, 2.5);
}

/** @gqlQueryField */
export function operation(info: GqlInfo): string {
  return info.operation.operation;
}

/** @gqlQueryField */
export function greeting(): Effect.Effect<string> {
  return Effect.succeed("hello");
}
`;

/** The app's server: the generated schema, wrapped for its Effect resolver. */
const APP = `import { GraphQLError } from "graphql";
import type { GraphQLSchema } from "graphql";
import { createServer } from "gratos-server";
import type { Server } from "gratos-server";
import { effect, effectSchema } from "gratos-server/effect";

export const QUERY = "{ item { id count price } operation greeting }";

export const makeServer = (schema: GraphQLSchema): Server =>
  createServer({
    schema: effectSchema(schema, {
      failure: (error: never) => new GraphQLError(String(error)),
      isFailure: (_error: unknown): _error is never => false,
    }),
    plugins: [effect()],
  });

export const ask = async (server: Server, query: string): Promise<string> => {
  const response = await server.handle(
    new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query }),
    }),
  );
  return response.text();
};
`;

/** A production start: the generated schema module and the app, never the compiler. */
/** Imports a value from the compiler's root entry, so its runtime export is exercised too. */
const COMPILER_RUNTIME = `import { packageName } from "gratos";

process.stdout.write(packageName);
`;

const SERVER_START = `import { ask, makeServer, QUERY } from "./app.ts";
import { getSchema } from "./generated/schema.ts";

process.stdout.write(await ask(makeServer(getSchema()), QUERY));
`;

const IMPORT_SERVER = `import { createServer } from "gratos-server";

process.stdout.write(typeof createServer);
`;

const DEV = `import { loadSchema } from "gratos/dev";
import { Result } from "effect";

import { ask, makeServer, QUERY } from "./app.ts";

const loaded = await loadSchema({
  tsconfig: new URL("../tsconfig.json", import.meta.url),
  load: () => import("./generated/schema.ts"),
  log: () => {},
});
if (Result.isFailure(loaded)) {
  process.stderr.write(loaded.failure.formatted);
  process.exit(1);
}
process.stdout.write(await ask(makeServer(loaded.success.getSchema()), QUERY));
`;

/** The app's entry under \`gratos dev\`: the generated schema on the server's Effect route. */
const DEV_ENTRY = `import * as HttpRouter from "effect/http/HttpRouter";
import { effectRouteLayer } from "gratos-server/effect";

import { makeServer } from "./app.ts";
import { getSchema } from "./generated/schema.ts";

export const appLayer = () =>
  HttpRouter.serve(effectRouteLayer(makeServer(getSchema())), {
    disableListenLog: true,
    disableLogger: true,
  });
`;

/** The boot module \`gratos dev\` runs: serveDev on a NodeHttpServer. */
const DEV_BOOT = `import { createServer } from "node:http";

// Subpaths: the barrel's cluster and RPC modules need the DOM's types.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer } from "effect";

const app = Layer.unwrap(
  Effect.promise(() => import("gratos/dev")).pipe(
    Effect.map((gratos) =>
      gratos.serveDev({
        app: new URL("devEntry.ts", import.meta.url),
        layer: (entry: typeof import("./devEntry.ts")) => entry.appLayer(),
      }),
    ),
  ),
);

app.pipe(
  Layer.provide(NodeServices.layer),
  Layer.provide(
    NodeHttpServer.layer(() => createServer(), {
      port: Number(process.env.PORT),
      host: "127.0.0.1",
      gracefulShutdownTimeout: "100 millis",
    }),
  ),
  Layer.launch,
  NodeRuntime.runMain,
);
`;

/**
 * Runs \`gratos dev\` (the installed binary, GRATOS_BIN) on the project: it answers, then a save
 * to a resolver's body is answered by the new code, in the same process. Prints what it saw.
 */
const DEV_SMOKE = `import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";

const port: number = await new Promise((resolve) => {
  const server = createServer();
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0));
  });
});
const child = spawn(
  process.execPath,
  [String(process.env.GRATOS_BIN), "dev", "--tsconfig", "tsconfig.json", "src/devBoot.ts"],
  { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PORT: String(port), NO_COLOR: "1" } },
);
let output = "";
child.stdout.on("data", (chunk) => (output += String(chunk)));
child.stderr.on("data", (chunk) => (output += String(chunk)));
const exited = new Promise((resolve) => child.once("exit", resolve));

const answer = async (): Promise<string | undefined> => {
  try {
    const response = await fetch("http://127.0.0.1:" + port + "/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "{ greeting }" }),
      signal: AbortSignal.timeout(2000),
    });
    return await response.text();
  } catch {
    return undefined;
  }
};
const until = async (expected: string, timeoutMs: number, log = ""): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await answer()) === expected && output.includes(log)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
};

const result = { served: false, reloaded: false, oneProcess: false, output: "" };
try {
  result.served = await until(JSON.stringify({ data: { greeting: "hello" } }), 30_000);
  writeFileSync(
    "src/models.ts",
    readFileSync("src/models.ts", "utf8").replace('Effect.succeed("hello")', 'Effect.succeed("reloaded")'),
  );
  // The new app may answer before the supervisor receives and logs its acknowledgement.
  result.reloaded = await until(JSON.stringify({ data: { greeting: "reloaded" } }), 15_000, "Gratos: reloaded (");
  result.oneProcess = output.split("Gratos: app started (pid").length - 1 === 1;
} finally {
  if (child.pid !== undefined) process.kill(-child.pid, "SIGTERM");
  const timer = setTimeout(() => child.pid !== undefined && process.kill(-child.pid, "SIGKILL"), 5000);
  await exited;
  clearTimeout(timer);
  result.output = output;
  process.stdout.write(JSON.stringify(result));
}
`;

/** jit() from its own entry, past its threshold: the jit phase shows that graphql-jit ran. */
const JIT = `import { createServer } from "gratos-server";
import { jit } from "gratos-server/jit";

import { ask } from "./app.ts";
import { getSchema } from "./generated/schema.ts";

const phases: Array<string> = [];
const server = createServer({
  schema: getSchema(),
  plugins: [
    jit({ after: 2 }),
    {
      onPhase: (phase) => {
        phases.push(phase.name);
        return undefined;
      },
    },
  ],
});
const answers = [];
for (let use = 1; use <= 3; use += 1) {
  answers.push(JSON.parse(await ask(server, "{ item { id count price } }")));
}
process.stdout.write(JSON.stringify({ answers, phases }));
`;

/** The core with none of the optional peers: a hand-written schema, every plugin of the entry. */
const CORE = `import { buildSchema } from "graphql";
import {
  apq,
  createServer,
  incremental,
  maskErrors,
  maxDepth,
  readOnly,
  reportErrors,
  serverTiming,
} from "gratos-server";

const server = createServer({
  schema: buildSchema("type Query { count: Int }"),
  rootValue: { count: 1 },
  plugins: [apq(), incremental(), maxDepth(5), readOnly(), serverTiming(), reportErrors(() => {}), maskErrors()],
});
const response = await server.handle(
  new Request("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ count }" }),
  }),
);
process.stdout.write(await response.text());
`;

const EXPECTED_ANSWER = {
  data: { item: { id: "1", count: 2, price: 2.5 }, operation: "query", greeting: "hello" },
};

/** The package roots (`…/node_modules/<name>`) of every loaded module of `name`. */
const copiesOf = (urls: ReadonlyArray<string>, name: string): ReadonlySet<string> => {
  const marker = `/node_modules/${name}/`;
  return new Set(
    urls.flatMap((url) => {
      const at = url.lastIndexOf(marker);
      return at === -1 ? [] : [url.slice(0, at + marker.length)];
    }),
  );
};

/** True when any module of `name` was loaded. */
const loads = (urls: ReadonlyArray<string>, name: string): boolean => copiesOf(urls, name).size > 0;

/** A package's version in the workspace (packages/<dir>/package.json). */
const workspaceVersion = (name: string): string => {
  const dir = PACKAGE_DIRS.get(name) ?? stop(`${name} is not a workspace package`);
  return (
    stringAt(parseJson(readFileSync(join(dir, "package.json"), "utf8")), "version") ??
    stop(`${dir}/package.json has no version`)
  );
};

/**
 * Where the project installs a package from: its tarball, or, when a publish plan leaves the
 * package out because the registry already has its version, the registry, at that exact version.
 */
type Source =
  | { readonly from: "tarball"; readonly packed: Packed }
  | { readonly from: "registry"; readonly version: string; readonly manifest: Json };

/** The registry's manifest of `name`@`version`, which must exist. */
const registryManifest = (name: string, version: string): Json => {
  const viewed = run(realpathSync(tmpdir()), "npm", ["view", `${name}@${version}`, "--json"]);
  if (viewed.status !== 0) {
    return stop(
      `the publish plan leaves out ${name}, so ${name}@${version} must be on the registry, but npm view failed:\n${show(viewed)}`,
    );
  }
  const manifest = parseJson(viewed.stdout);
  // npm view prints an array when a range matches several versions; an exact version is one.
  return isArray(manifest) ? (manifest.at(-1) ?? null) : manifest;
};

const main = (): void => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { peers: { type: "string" }, keep: { type: "boolean", default: false } },
  });
  const [tarballDir] = positionals;
  const mode = values.peers;
  if (tarballDir === undefined || mode === undefined || !isMode(mode) || positionals.length > 1) {
    return stop(
      "usage: node scripts/install-test.ts <tarball-dir> --peers min|newest|core [--keep]",
    );
  }

  // The tarballs, by package name.
  const dir = resolve(tarballDir);
  const planned = ((): ReadonlyArray<PackedRelease> | undefined => {
    try {
      return readPackDir(dir);
    } catch (error) {
      return stop(error instanceof Error ? error.message : String(error));
    }
  })();
  if (planned !== undefined && planned.length === 0) {
    log(`${dir}'s publish plan publishes nothing: there is nothing to test`);
    return;
  }
  const packed = new Map<string, Packed>();
  if (planned === undefined) {
    const tarballs = readdirSync(dir).filter((file) => file.endsWith(".tgz"));
    for (const tarball of tarballs) {
      const file = join(dir, tarball);
      const files = readTarball(file);
      const manifest = manifestOf(files);
      const name = stringAt(manifest, "name") ?? stop(`${tarball} has no package name`);
      packed.set(name, { name, file, manifest, files });
    }
    expect(
      tarballs.length === 2 && packed.has(COMPILER) && packed.has(SERVER),
      `${dir} holds the two tarballs only`,
      tarballs.join("\n"),
    );
  } else {
    // readPackDir checked each tarball against its own plan entry, and that the plan publishes
    // only the two packages, each once, and that the dir holds no other tarball.
    for (const release of planned) {
      log(`ok   ${release.path} is ${release.name}@${release.version}, as its plan entry says`);
      packed.set(release.name, release);
    }
  }

  // Each package the project installs, from its tarball, or from the registry when the plan
  // leaves it out (it is never added to the plan: the plan stays what Changesets publishes).
  const needed = mode === "core" ? [SERVER] : [COMPILER, SERVER];
  const sources = new Map<string, Source>(
    needed.map((name): [string, Source] => {
      const tarball = packed.get(name);
      if (tarball !== undefined) {
        return [name, { from: "tarball", packed: tarball }];
      }
      const version = workspaceVersion(name);
      log(`${name} is not in the publish plan: installing ${name}@${version} from the registry`);
      return [name, { from: "registry", version, manifest: registryManifest(name, version) }];
    }),
  );
  const manifestOfSource = (name: string): Json => {
    const source = sources.get(name);
    return source === undefined
      ? null
      : source.from === "tarball"
        ? source.packed.manifest
        : source.manifest;
  };

  log("inspecting the tarballs");
  for (const release of packed.values()) {
    inspect(release);
    if (release.name === COMPILER) {
      inspectCompiler(release);
    }
  }
  const version = stringAt(manifestOfSource(COMPILER), "version") ?? "";

  // The project, outside the workspace.
  const project = mkdtempSync(join(realpathSync(tmpdir()), "gratos-install-test-"));
  expect(
    relative(root, project).startsWith(".."),
    `the project ${project} is outside the workspace`,
  );
  const peerRange = (name: string): string =>
    needed
      .map((pkg) => stringAt(recordAt(manifestOfSource(pkg), "peerDependencies"), name))
      .find((range) => range !== undefined) ?? stop(`no package has ${name} as a peer`);
  const spec = (name: string): string =>
    mode === "newest" ? peerRange(name) : catalogVersion(name);
  const packageSpec = (name: string): string => {
    const source = sources.get(name);
    return source === undefined
      ? stop(`no source for ${name}`)
      : source.from === "tarball"
        ? `file:${source.packed.file}`
        : source.version;
  };
  const dependencies = {
    ...Object.fromEntries(needed.map((name) => [name, packageSpec(name)])),
    ...(mode === "core"
      ? { graphql: spec("graphql") }
      : Object.fromEntries(PEERS.map((name) => [name, spec(name)]))),
  };
  const devDependencies: Record<string, string> =
    mode === "core"
      ? {}
      : mode === "newest"
        ? {
            typescript: `^${catalogVersion("typescript")}`,
            "@types/node": `^${catalogVersion("@types/node")}`,
          }
        : {
            typescript: catalogVersion("typescript"),
            "@types/node": catalogVersion("@types/node"),
          };
  writeFileSync(
    join(project, "package.json"),
    `${JSON.stringify(
      { name: "gratos-install-test", private: true, type: "module", dependencies, devDependencies },
      null,
      2,
    )}\n`,
  );
  log(`installing in ${project} (--peers ${mode})`);
  const install = run(project, "npm", ["install", "--no-audit", "--no-fund"]);
  if (install.status !== 0) {
    return stop(`npm install failed:\n${show(install)}`);
  }
  const installed = (name: string): string | undefined => {
    const file = join(project, "node_modules", name, "package.json");
    return existsSync(file)
      ? stringAt(parseJson(readFileSync(file, "utf8")), "version")
      : undefined;
  };
  for (const name of [COMPILER, SERVER, ...PEERS, "typescript", "@types/node"]) {
    log(`installed ${name}@${installed(name) ?? "(none)"}`);
  }
  // Where npm took each package from, as its lockfile records it.
  const lock = parseJson(readFileSync(join(project, "package-lock.json"), "utf8"));
  for (const [name, source] of sources) {
    const resolved = stringAt(
      recordAt(recordAt(lock, "packages"), `node_modules/${name}`),
      "resolved",
    );
    if (source.from === "tarball") {
      expect(
        resolved !== undefined && resolved.startsWith("file:"),
        `${name} is installed from its tarball`,
        String(resolved),
      );
    } else {
      expect(
        installed(name) === source.version &&
          resolved !== undefined &&
          /^https?:\/\//.test(resolved),
        `${name}@${source.version} is installed from the registry (${String(resolved)})`,
      );
    }
  }
  if (mode === "min") {
    for (const name of PEERS) {
      expect(
        installed(name) === catalogVersion(name),
        `${name} is the catalog's ${catalogVersion(name)}`,
      );
    }
  }

  // gratos writes into src/generated/ but, as Grats, does not create it.
  mkdirSync(join(project, "src", "generated"), { recursive: true });
  const recorder = join(project, "record.mjs");
  writeFileSync(recorder, RECORDER);
  const write = (file: string, content: string) => writeFileSync(join(project, file), content);

  /** Runs `args` with the recorder preloaded; returns the run and every module it loaded. */
  const traced = (label: string, command: string, args: ReadonlyArray<string>) => {
    const records = join(project, ".records", label);
    mkdirSync(records, { recursive: true });
    const result = run(project, command, args, {
      NODE_OPTIONS: `--import=${pathToFileURL(recorder).href}`,
      GRATOS_RECORD_DIR: records,
    });
    const urls = readdirSync(records).flatMap((file) => {
      const list = parseJson(readFileSync(join(records, file), "utf8"));
      return Array.isArray(list) ? list.filter((url) => typeof url === "string") : [];
    });
    return { result, urls };
  };

  if (mode === "core") {
    for (const name of ["effect", "graphql-jit", "typescript", COMPILER]) {
      expect(installed(name) === undefined, `${name} is not installed`);
    }
    write("src/core.ts", CORE);
    const core = traced("core", process.execPath, ["src/core.ts"]);
    expect(
      core.result.status === 0 && core.result.stdout === JSON.stringify({ data: { count: 1 } }),
      `the core answers a query with none of the optional peers`,
      show(core.result),
    );
    expect(!loads(core.urls, "effect"), "the core loads no effect");
    expect(!loads(core.urls, "graphql-jit"), "the core loads no graphql-jit");
    expect(copiesOf(core.urls, "graphql").size === 1, "the core loads one copy of graphql");
  } else {
    write("tsconfig.json", `${JSON.stringify(TSCONFIG, null, 2)}\n`);
    write("src/models.ts", MODELS);
    write("src/app.ts", APP);
    write("src/server.ts", SERVER_START);
    write("src/importServer.ts", IMPORT_SERVER);
    write("src/dev.ts", DEV);
    write("src/jit.ts", JIT);
    write("src/devEntry.ts", DEV_ENTRY);
    write("src/devBoot.ts", DEV_BOOT);
    write("src/devSmoke.ts", DEV_SMOKE);

    // The CLI.
    const printed = run(project, "npx", ["--no", "--", "gratos", "--version"]);
    expect(
      printed.status === 0 && printed.stdout === `gratos v${version}\n`,
      `npx gratos --version prints gratos v${version}`,
      show(printed),
    );
    const generated = traced("cli", "npx", ["--no", "--", "gratos"]);
    expect(
      generated.result.status === 0,
      `npx gratos generates the schema`,
      show(generated.result),
    );
    const sdl = (() => {
      try {
        return readFileSync(join(project, "src", "generated", "schema.graphql"), "utf8");
      } catch {
        return "";
      }
    })();
    const ts = (() => {
      try {
        return readFileSync(join(project, "src", "generated", "schema.ts"), "utf8");
      } catch {
        return "";
      }
    })();
    for (const [field, scalar] of [
      ["id", "ID"],
      ["count", "Int"],
      ["price", "Float"],
    ]) {
      expect(
        new RegExp(`^  ${field}: ${scalar}!?$`, "m").test(sdl),
        `the schema types Item.${field} as ${scalar}, read from the installed declarations`,
      );
    }
    expect(
      /^ {2}operation: String!?$/m.test(sdl),
      "the GqlInfo argument is not a GraphQL argument",
    );
    expect(
      ["GraphQLID", "GraphQLInt", "GraphQLFloat"].every((scalar) => ts.includes(scalar)),
      "the TypeScript schema uses graphql's ID, Int and Float",
    );
    expect(
      generated.urls.some((url) => url.includes(`/node_modules/${COMPILER}/dist/cli.js`)),
      "the CLI that ran is the installed dist/cli.js",
    );
    expect(
      !generated.urls.some((url) => url.includes("typescript-baseline")),
      "the installed CLI never loads typescript-baseline",
    );

    // Types, with a stock TypeScript 7 and no skipLibCheck.
    const tsc = run(project, join(project, "node_modules", ".bin", "tsc"), [
      "--noEmit",
      "-p",
      "tsconfig.json",
    ]);
    const tscVersion = run(project, join(project, "node_modules", ".bin", "tsc"), ["--version"]);
    expect(
      tsc.status === 0,
      `tsc --noEmit passes with skipLibCheck: false (${tscVersion.stdout.trim()})`,
      show(tsc),
    );

    // The compiler's root entry at run time, not only for types.
    write("src/runtime.ts", COMPILER_RUNTIME);
    const runtime = run(project, process.execPath, ["src/runtime.ts"]);
    expect(
      runtime.status === 0 && runtime.stdout === COMPILER,
      `the compiler's root entry runs: packageName is ${COMPILER}`,
      show(runtime),
    );

    // The core entry alone.
    const imported = traced("import", process.execPath, ["src/importServer.ts"]);
    expect(imported.result.stdout === "function", `${SERVER} imports`, show(imported.result));
    expect(!loads(imported.urls, "graphql-jit"), `importing ${SERVER} loads no graphql-jit`);
    expect(!loads(imported.urls, "effect"), `importing ${SERVER} loads no effect`);

    // A production start of the server, with the Effect layer.
    const started = traced("server", process.execPath, ["src/server.ts"]);
    expect(
      started.result.status === 0 && started.result.stdout === JSON.stringify(EXPECTED_ANSWER),
      `the server from ${SERVER} and /effect answers a query`,
      show(started.result),
    );
    expect(!loads(started.urls, "typescript"), "a production start never loads typescript");
    expect(!loads(started.urls, COMPILER), `a production start never loads ${COMPILER}`);
    expect(copiesOf(started.urls, "effect").size === 1, "the server loads one copy of effect");
    expect(copiesOf(started.urls, "graphql").size === 1, "the server loads one copy of graphql");

    // jit() from /jit, past its threshold.
    const jitted = traced("jit", process.execPath, ["src/jit.ts"]);
    const jitOutput = (() => {
      try {
        return parseJson(jitted.result.stdout);
      } catch {
        return null;
      }
    })();
    const answers = isRecord(jitOutput) ? jitOutput["answers"] : undefined;
    const phases = isRecord(jitOutput) ? jitOutput["phases"] : undefined;
    const item = { data: { item: EXPECTED_ANSWER.data.item } };
    expect(
      jitted.result.status === 0 &&
        Array.isArray(answers) &&
        answers.length === 3 &&
        answers.every((answer) => JSON.stringify(answer) === JSON.stringify(item)),
      `jit() from /jit answers three times`,
      show(jitted.result),
    );
    expect(
      Array.isArray(phases) && phases.includes("jit"),
      `jit() compiled the query past its threshold (phases ${JSON.stringify(phases)})`,
    );
    expect(
      [...copiesOf(jitted.urls, "graphql-jit")].every((copy) =>
        copy.startsWith(pathToFileURL(project).href),
      ) && loads(jitted.urls, "graphql-jit"),
      "jit() runs the project's graphql-jit",
    );

    // The dev boot step, from scratch: it regenerates the schema the CLI wrote.
    const cliSchema = ts;
    for (const file of ["schema.ts", "schema.graphql"]) {
      rmSync(join(project, "src", "generated", file), { force: true });
    }
    const booted = traced("dev", process.execPath, ["src/dev.ts"]);
    expect(
      booted.result.status === 0 && booted.result.stdout === JSON.stringify(EXPECTED_ANSWER),
      `${COMPILER}/dev boots once and its schema answers`,
      show(booted.result),
    );
    expect(
      existsSync(join(project, "src", "generated", "schema.ts")) &&
        readFileSync(join(project, "src", "generated", "schema.ts"), "utf8") === cliSchema,
      "the boot step writes the schema the CLI wrote",
    );
    expect(copiesOf(booted.urls, "effect").size === 1, "/dev loads one copy of effect");
    expect(copiesOf(booted.urls, "graphql").size === 1, "/dev loads one copy of graphql");
    expect(
      !booted.urls.some((url) => url.includes("typescript-baseline")),
      "/dev never loads typescript-baseline",
    );

    // \`gratos dev\`, from the installed binary: it serves, and a save reloads the app in place.
    const compilerDir = join(project, "node_modules", COMPILER);
    const bin = recordAt(parseJson(readFileSync(join(compilerDir, "package.json"), "utf8")), "bin")[
      "gratos"
    ];
    const smoke = run(project, process.execPath, ["src/devSmoke.ts"], {
      GRATOS_BIN: typeof bin === "string" ? join(compilerDir, bin) : "",
    });
    // What devSmoke.ts printed: a JSON object, or nothing it could print.
    const sawField = (key: string): Json | undefined => {
      try {
        const saw = parseJson(smoke.stdout);
        return isRecord(saw) ? saw[key] : undefined;
      } catch {
        return undefined;
      }
    };
    expect(
      smoke.status === 0 && sawField("served") === true,
      "gratos dev serves the app",
      `${show(smoke)}\n${String(sawField("output"))}`,
    );
    expect(
      sawField("reloaded") === true && sawField("oneProcess") === true,
      "gratos dev reloads a resolver's new body in the same process",
      String(sawField("output")),
    );
  }

  if (failures.length > 0) {
    log(`${failures.length} failed (the project is kept: ${project}):`);
    for (const failure of failures) {
      log(`  ${failure}`);
    }
    process.exit(1);
  }
  if (values.keep) {
    log(`passed (--peers ${mode}); the project is kept: ${project}`);
  } else {
    rmSync(project, { recursive: true, force: true });
    log(`passed (--peers ${mode})`);
  }
};

main();
