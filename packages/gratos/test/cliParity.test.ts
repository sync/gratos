// Parity tests verifying `src/cli.ts` (fast path + fallback) matches `src/cliEffect.ts`
// (`effect/cli`) in exit code, stdout, and stderr across help, version (with and without color),
// repeated/unknown flags, relative --tsconfig ordering, stale --check, experimental warnings,
// missing tsconfig, invalid config, and valid runs.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const packageDir = join(import.meta.dirname, "..");
const fastCli = join(packageDir, "src", "cli.ts");
const effectCli = join(packageDir, "src", "cliEffect.ts");
const smokeTsconfig = join(import.meta.dirname, "smoke", "tsconfig.json");

const tempDirs: Array<string> = [];
const makeTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const emptyDir = makeTempDir("gratos-cli-empty-");
const invalidDir = makeTempDir("gratos-cli-invalid-");
const invalidTsconfig = join(invalidDir, "tsconfig.json");
writeFileSync(invalidTsconfig, JSON.stringify({ gratos: { tsSchema: 123, unknownKey: true } }));

const staleDir = makeTempDir("gratos-cli-stale-");
const staleTsconfig = join(staleDir, "tsconfig.json");
writeFileSync(staleTsconfig, JSON.stringify({ compilerOptions: { strict: true } }));
writeFileSync(
  join(staleDir, "model.ts"),
  '/** @gqlQueryField */\nexport function hi(): string { return "hi"; }\n',
);

const warnDir = makeTempDir("gratos-cli-warn-");
const warnTsconfig = join(warnDir, "tsconfig.json");
writeFileSync(
  warnTsconfig,
  JSON.stringify({
    compilerOptions: { strict: true },
    gratos: { EXPERIMENTAL__emitMetadata: true },
  }),
);
writeFileSync(
  join(warnDir, "model.ts"),
  '/** @gqlQueryField */\nexport function hi(): string { return "hi"; }\n',
);

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const COLOR_VARIABLES = new Set(["FORCE_COLOR", "NO_COLOR", "NODE_DISABLE_COLORS"]);

const runCli = (
  script: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> } = {},
) => {
  // The colour variables come only from the case, never from the shell that runs the tests.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !COLOR_VARIABLES.has(name)),
  );
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: options.cwd ?? packageDir,
    env: { ...env, ...options.env },
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout,
    // Node's warnings name the process id.
    stderr: result.stderr.replaceAll(/\(node:\d+\)/g, "(node:<PID>)"),
  };
};

const COLOR_ENV = { TERM: "xterm-256color", FORCE_COLOR: "1" } as const;
const CONFLICTING_COLOR_ENV = { FORCE_COLOR: "1", NO_COLOR: "1" } as const;

const setupGenerateProject = () => {
  const dir = makeTempDir("gratos-cli-gen-");
  const tsconfig = join(dir, "tsconfig.json");
  writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: { strict: true },
      gratos: { EXPERIMENTAL__emitMetadata: true },
    }),
  );
  writeFileSync(
    join(dir, "model.ts"),
    '/** @gqlQueryField */\nexport function hi(): string { return "hi"; }\n',
  );
  return { dir, tsconfig };
};

describe("CLI fast-path parity with effect/cli", () => {
  const cases: ReadonlyArray<
    readonly [
      string,
      ReadonlyArray<string>,
      { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> }?,
    ]
  > = [
    ["--help", ["--help"]],
    ["-h", ["-h"]],
    ["--check --help", ["--check", "--help"]],
    ["dev --help", ["dev", "--help"]],
    ["--version", ["--version"]],
    ["-v", ["-v"]],
    ["-V", ["-V"]],
    ["--version with FORCE_COLOR=1", ["--version"], { env: COLOR_ENV }],
    ["-v with FORCE_COLOR=1", ["-v"], { env: COLOR_ENV }],
    ["--check --check", ["--check", "--check", "--tsconfig", smokeTsconfig]],
    ["--version --version", ["--version", "--version"]],
    ["-vv", ["-vv"]],
    ["repeated --tsconfig", ["--tsconfig", "a", "--tsconfig", "b"]],
    ["unknown flag --watch", ["--watch"]],
    ["unknown flag --fix", ["--fix"]],
    ["removed subcommand locate", ["locate", "User.name"]],
    ["--tsconfig missing value", ["--tsconfig"]],
    ["--tsconfig with flag-like value", ["--tsconfig", "--check"]],
    ["missing tsconfig via ancestor search", [], { cwd: emptyDir }],
    ["missing explicit tsconfig", ["--tsconfig", join(emptyDir, "missing.json")]],
    ["invalid gratos config", ["--tsconfig", invalidTsconfig]],
    ["valid --check --tsconfig", ["--check", "--tsconfig", smokeTsconfig]],
    ["valid --check --tsconfig=", ["--check", `--tsconfig=${smokeTsconfig}`]],
    [
      "valid --check with FORCE_COLOR=1",
      ["--check", "--tsconfig", smokeTsconfig],
      { env: COLOR_ENV },
    ],
    ["relative --tsconfig before --check", ["--tsconfig", "test/smoke/tsconfig.json", "--check"]],
    ["relative --tsconfig after --check", ["--check", "--tsconfig", "test/smoke/tsconfig.json"]],
    ["stale --check (exit 1)", ["--check", "--tsconfig", staleTsconfig]],
    [
      "stale --check with FORCE_COLOR=1",
      ["--check", "--tsconfig", staleTsconfig],
      { env: COLOR_ENV },
    ],
    ["config with experimental warning (--check)", ["--check", "--tsconfig", warnTsconfig]],
    [
      "valid --check with FORCE_COLOR=1 and NO_COLOR=1",
      ["--check", "--tsconfig", smokeTsconfig],
      { env: CONFLICTING_COLOR_ENV },
    ],
    [
      "valid --check with FORCE_COLOR=1 and NODE_DISABLE_COLORS=1",
      ["--check", "--tsconfig", smokeTsconfig],
      { env: { FORCE_COLOR: "1", NODE_DISABLE_COLORS: "1" } },
    ],
  ];

  for (const [label, args, options] of cases) {
    it(`matches exit code, stdout, and stderr for ${label}`, () => {
      const actual = runCli(fastCli, args, options);
      const expected = runCli(effectCli, args, options);
      expect(actual).toEqual(expected);
    });
  }

  it("matches a normal generate run with FORCE_COLOR=1 and an experimental warning", () => {
    const fastProj = setupGenerateProject();
    const effectProj = setupGenerateProject();
    const actual = runCli(fastCli, ["--tsconfig", fastProj.tsconfig], { env: COLOR_ENV });
    const expected = runCli(effectCli, ["--tsconfig", effectProj.tsconfig], { env: COLOR_ENV });
    expect({
      status: actual.status,
      stdout: actual.stdout,
      stderr: actual.stderr.replaceAll(fastProj.dir, "<DIR>"),
    }).toEqual({
      status: expected.status,
      stdout: expected.stdout,
      stderr: expected.stderr.replaceAll(effectProj.dir, "<DIR>"),
    });
  });
});
