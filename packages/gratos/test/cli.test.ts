// The `gratos` CLI (docs/plan.html M3), run as the real binary under plain Node 26 (no build
// step) on a copy of the smoke fixture: it writes both files, writes nothing when they are up to
// date, and `--check` writes nothing and exits 1 when a file is stale. The generated schema
// typechecks with tsc and Node executes it, the committed smoke schema is exactly what the CLI
// generates, and the CLI never loads the TypeScript 5.9.2 baseline. Grats' flags and commands
// that Gratos removed are refused, and the ones it keeps run, exactly as the differences page
// (llm-docs/gratos/differences.md, docs/plan.html F4) lists them.
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { scratchProject, smokeCopy } from "./support/scratch.ts";

const packageDir = join(import.meta.dirname, "..");
const cli = join(packageDir, "src", "cli.ts");
const smokeDir = join(import.meta.dirname, "smoke");
const recordModules = join(import.meta.dirname, "support", "recordModules.ts");
const runSmoke = join(import.meta.dirname, "support", "runSmoke.ts");

const decodeUrls = Schema.decodeUnknownSync(Schema.Array(Schema.String));
const PackageBin = Schema.Struct({ bin: Schema.Record(Schema.String, Schema.String) });

/**
 * The package's own version, which the CLI prints. Read, not written out: Changesets bumps it in
 * the Version Packages PR, and that PR's `ci` and the release gate run these tests.
 */
const { version: packageVersion } = Schema.decodeUnknownSync(
  Schema.Struct({ version: Schema.String }),
)(JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")));

const differences = readFileSync(join(packageDir, "llm-docs", "gratos", "differences.md"), "utf8");

/** Grats' flags and commands Gratos removed, with the argv that tries each. */
const REMOVED = {
  "--watch": ["--watch"],
  "--fix": ["--fix"],
  locate: ["locate", "User.name"],
} as const;

/** The flags it keeps or adds. */
const ACCEPTED = ["--tsconfig", "--version", "--check"] as const;

const project = smokeCopy("cli");
const tsconfig = project.path("tsconfig.json");
const modulesFile = project.path("modules.json");

/** Runs `node src/cli.ts …args` the way the `gratos` bin does. */
const gratos = (args: ReadonlyArray<string>, options: { cwd?: string; record?: boolean } = {}) =>
  spawnSync(
    process.execPath,
    [...(options.record === true ? ["--import", recordModules] : []), cli, ...args],
    {
      cwd: options.cwd ?? packageDir,
      env: { ...process.env, GRATOS_RECORD_MODULES: modulesFile },
      encoding: "utf8",
    },
  );

const mtimeOf = (path: string): number => statSync(path).mtimeMs;
/** stderr is exactly one line (and its newline), starting with `prefix`. */
const expectOneLine = (stderr: string, prefix: string): void => {
  expect(stderr.endsWith("\n")).toBe(true);
  expect(stderr.slice(0, -1)).not.toContain("\n");
  expect(stderr.startsWith(prefix)).toBe(true);
};

let firstRun: ReturnType<typeof gratos>;
beforeAll(() => {
  firstRun = gratos(["--tsconfig", tsconfig], { record: true });
}, 60_000);
afterAll(() => {
  project.remove();
});

describe("gratos CLI", () => {
  it("writes both files", () => {
    expect(firstRun.stderr).not.toContain("context canceled");
    expect(firstRun.status).toBe(0);
    expect(firstRun.stderr).toBe(
      `Gratos: Wrote \`${project.path("schema.graphql")}\`.\nGratos: Wrote \`${project.path("schema.ts")}\`.\n`,
    );
    const sdl = readFileSync(project.path("schema.graphql"), "utf8");
    // ID and Int are the built-in scalars from Types.ts, imported through gratos.
    expect(sdl).toContain("  id: ID\n");
    expect(sdl).toContain("  quantity: Int\n");
    expect(sdl).toContain("scalar DateTime");
    const schema = readFileSync(project.path("schema.ts"), "utf8");
    expect(schema).toContain('import type { GratosSchema, GqlScalar } from "gratos";');
    expect(schema).toContain('from "./models/Order.ts";');
  });

  it("generated the committed smoke schema (pnpm codegen runs this CLI)", () => {
    for (const file of ["schema.graphql", "schema.ts"]) {
      expect(readFileSync(project.path(file), "utf8")).toBe(
        readFileSync(join(smokeDir, file), "utf8"),
      );
    }
  });

  it("keeps the fallback config decoder and TypeScript 5.9.2 out of valid CLI runs", () => {
    const urls = decodeUrls(JSON.parse(readFileSync(modulesFile, "utf8")));
    expect(
      urls.some((url) => url.includes("/typescript@7.1.2/") && url.includes("/api/sync/")),
    ).toBe(true);
    expect(urls.some((url) => url.endsWith("/src/cli.ts"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/compiler/config/configFast.ts"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/compiler/config/config.ts"))).toBe(false);
    expect(urls.some((url) => url.endsWith("/effect/dist/Schema.js"))).toBe(false);
    expect(
      urls.filter((url) => url.includes("typescript@5.9.2") || url.includes("typescript-baseline")),
    ).toEqual([]);
  });

  it("writes nothing when the files are up to date", () => {
    const before = [mtimeOf(project.path("schema.graphql")), mtimeOf(project.path("schema.ts"))];
    const run = gratos(["--tsconfig", tsconfig]);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe(
      "Gratos: `schema.graphql` is up to date.\nGratos: `schema.ts` is up to date.\n",
    );
    expect([mtimeOf(project.path("schema.graphql")), mtimeOf(project.path("schema.ts"))]).toEqual(
      before,
    );
  });

  it("finds the nearest tsconfig.json without --tsconfig", () => {
    const run = gratos([], { cwd: project.path("models") });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain("Gratos: `schema.graphql` is up to date.");
  });

  it("--check exits 0 and writes nothing when the files are up to date", () => {
    const run = gratos(["--check", "--tsconfig", tsconfig]);
    expect(run.status).toBe(0);
  });

  it("--check exits 1, names the stale file and writes nothing", () => {
    const sdlPath = project.path("schema.graphql");
    const original = readFileSync(sdlPath, "utf8");
    writeFileSync(sdlPath, `${original}# edited\n`);
    const tsBefore = mtimeOf(project.path("schema.ts"));
    try {
      const run = gratos(["--check", "--tsconfig", tsconfig]);
      expect(run.status).toBe(1);
      expect(run.stderr).toBe("Gratos: `schema.graphql` is out of date. Run `gratos`.\n");
      expect(readFileSync(sdlPath, "utf8")).toBe(`${original}# edited\n`);
      expect(mtimeOf(project.path("schema.ts"))).toBe(tsBefore);
    } finally {
      writeFileSync(sdlPath, original);
    }
  });

  it("--check reports a missing file as out of date", () => {
    const tsPath = project.path("schema.ts");
    const original = readFileSync(tsPath, "utf8");
    rmSync(tsPath);
    try {
      const run = gratos(["--check", "--tsconfig", tsconfig]);
      expect(run.status).toBe(1);
      expect(run.stderr).toBe("Gratos: `schema.ts` is out of date. Run `gratos`.\n");
    } finally {
      writeFileSync(tsPath, original);
    }
  });

  it("creates the folders of its output files, which --check does not", () => {
    const missing = smokeCopy("cli-missing-folder");
    try {
      const config = missing.path("tsconfig.json");
      writeFileSync(
        config,
        readFileSync(config, "utf8")
          .replace("./schema.graphql", "./sdl/deep/schema.graphql")
          .replace("./schema.ts", "./generated/schema.ts"),
      );
      const checked = gratos(["--check", "--tsconfig", config]);
      expect(checked.status).toBe(1);
      expect(checked.stderr).toContain("`sdl/deep/schema.graphql` is out of date.");
      expect(existsSync(missing.path("sdl"))).toBe(false);
      expect(existsSync(missing.path("generated"))).toBe(false);

      const run = gratos(["--tsconfig", config]);
      expect(run.stderr).toBe(
        `Gratos: Wrote \`${missing.path("sdl/deep/schema.graphql")}\`.\nGratos: Wrote \`${missing.path("generated/schema.ts")}\`.\n`,
      );
      expect(run.status).toBe(0);
      expect(gratos(["--check", "--tsconfig", config]).status).toBe(0);
    } finally {
      missing.remove();
    }
  });

  it("exits 1 with a clean message when an output file cannot be read", () => {
    const sdlPath = project.path("schema.graphql");
    chmodSync(sdlPath, 0o000);
    try {
      for (const args of [["--check"], []]) {
        const run = gratos([...args, "--tsconfig", tsconfig]);
        expect(run.status).toBe(1);
        expectOneLine(run.stderr, `Gratos: Could not read \`${sdlPath}\`: PermissionDenied: `);
      }
    } finally {
      chmodSync(sdlPath, 0o644);
    }
  });

  it("exits 1 with a clean message when an output file cannot be written", () => {
    const tsPath = project.path("schema.ts");
    const original = readFileSync(tsPath, "utf8");
    writeFileSync(tsPath, `${original}//`);
    chmodSync(tsPath, 0o444);
    try {
      const run = gratos(["--tsconfig", tsconfig]);
      expect(run.status).toBe(1);
      expectOneLine(run.stderr, `Gratos: Could not write \`${tsPath}\`: PermissionDenied: `);
    } finally {
      chmodSync(tsPath, 0o644);
      writeFileSync(tsPath, original);
    }
  });

  it("generates a schema that typechecks with tsc --noEmit", () => {
    const tsc = join(packageDir, "node_modules", ".bin", "tsc");
    expect(() =>
      execFileSync(tsc, ["--noEmit", "-p", tsconfig], { encoding: "utf8", stdio: "pipe" }),
    ).not.toThrow();
  });

  it("generates a schema that Node imports and executes", () => {
    const output = execFileSync(process.execPath, [runSmoke, project.path("query.ts")], {
      cwd: packageDir,
      encoding: "utf8",
    });
    expect(JSON.parse(output)).toEqual({
      data: {
        orders: [
          {
            id: "o1",
            quantity: 2,
            customer: { id: "u1", name: "Ada", joinedAt: "2026-01-02T03:04:05.000Z" },
          },
        ],
      },
    });
  });

  it("exits 1 with Gratos' diagnostics for an invalid project", () => {
    const invalid = scratchProject("cli-invalid", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, module: "nodenext", moduleResolution: "nodenext" },
        include: ["*.ts"],
      }),
      "query.ts": "/** @gqlQueryField */\nexport function count(): number {\n  return 1;\n}\n",
    });
    try {
      const run = gratos(["--tsconfig", invalid.path("tsconfig.json")]);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("Unexpected number type.");
    } finally {
      invalid.remove();
    }
  });

  it("exits 1 for an invalid gratos config", () => {
    const invalid = scratchProject("cli-config", {
      "tsconfig.json": JSON.stringify({ include: ["*.ts"], gratos: { nullableByDefault: "yes" } }),
    });
    try {
      const run = gratos(["--tsconfig", invalid.path("tsconfig.json")]);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("its `gratos` config is invalid");
      expect(run.stderr).toContain("nullableByDefault");
    } finally {
      invalid.remove();
    }
  });

  // The key before 0.4.0: an error that says to rename it, never read as an alias.
  for (const [name, rewrite] of [
    ["alone", (text: string) => text.replace('"gratos":', '"grats":')],
    ["as null", (text: string) => text.replace('"gratos":', '"grats": null, "gratos":')],
    ["beside gratos", (text: string) => text.replace('"gratos":', '"grats": {}, "gratos":')],
  ] as const) {
    for (const flags of [[], ["--check"]] as const) {
      it(`exits 1 for a grats key ${name}${flags.length > 0 ? " with --check" : ""}, and writes nothing`, () => {
        const project = smokeCopy("cli-grats-key");
        try {
          const tsconfig = project.path("tsconfig.json");
          writeFileSync(tsconfig, rewrite(readFileSync(tsconfig, "utf8")));
          const before = readdirSync(project.dir).toSorted();
          const run = gratos([...flags, "--tsconfig", tsconfig]);
          expect(run.status).toBe(1);
          expect(run.stderr).toContain("its `grats` key is no longer read: rename it to `gratos`");
          expect(readdirSync(project.dir).toSorted()).toEqual(before);
        } finally {
          project.remove();
        }
      });
    }
  }

  it("is the package's `gratos` bin, runnable as an executable", () => {
    const { bin } = Schema.decodeUnknownSync(PackageBin)(
      JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")),
    );
    expect(bin).toEqual({ gratos: "./src/cli.ts" });
    expect(readFileSync(cli, "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(() => accessSync(cli, constants.X_OK)).not.toThrow();
    const version = execFileSync(cli, ["--version"], { encoding: "utf8" });
    expect(version).toBe(`gratos v${packageVersion}\n`);
  });

  // Upstream Grats documents `-V, --version`; effect/cli's built-in alias is `-v`.
  it.each(["--version", "-v", "-V"])("prints its version for %s and exits 0", (flag) => {
    const run = gratos([flag]);
    expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({
      status: 0,
      stdout: `gratos v${packageVersion}\n`,
      stderr: "",
    });
  });
});

describe("Grats' CLI in Gratos (llm-docs/gratos/differences.md)", () => {
  /** The rows of the page's CLI table: each flag or command, and whether Gratos removed it. */
  const rows = (() => {
    const start = differences.indexOf("\n## The `gratos` CLI\n");
    const end = differences.indexOf("\n## ", start + 1);
    return differences
      .slice(start, end)
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => {
        const [, name = "", status = ""] = line.split("|").map((cell) => cell.trim());
        return { name: name.replaceAll("`", ""), removed: status.startsWith("Removed") };
      });
  })();

  it("lists exactly the removed and the accepted ones", () => {
    expect(rows.filter((row) => row.removed).map((row) => row.name)).toEqual(Object.keys(REMOVED));
    expect(rows.filter((row) => !row.removed).map((row) => row.name)).toEqual([...ACCEPTED]);
  });

  it.each(Object.entries(REMOVED))("refuses %s: exits 1 and writes nothing", (name, args) => {
    const files = [project.path("schema.graphql"), project.path("schema.ts")];
    const before = files.map(mtimeOf);
    const run = gratos([...args, "--tsconfig", tsconfig]);
    expect(run.status).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain(
      name.startsWith("--")
        ? `Unrecognized flag: ${name} in command gratos`
        : // `gratos dev` makes the command take subcommands: another word is not one.
          `Unknown subcommand "${name}" for "gratos"`,
    );
    expect(files.map(mtimeOf)).toEqual(before);
  });

  it.each(ACCEPTED)("accepts %s: exits 0", (flag) => {
    const run = gratos(flag === "--tsconfig" ? [flag, tsconfig] : [flag, "--tsconfig", tsconfig]);
    expect({ status: run.status, stderr: run.stderr }).toEqual({
      status: 0,
      stderr:
        flag === "--version"
          ? ""
          : "Gratos: `schema.graphql` is up to date.\nGratos: `schema.ts` is up to date.\n",
    });
  });
});
