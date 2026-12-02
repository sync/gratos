// gratos/compile (src/compileSource.ts, docs/plan.html "A compile playground", P1): sources held
// in memory compile to exactly the files, warnings and messages the CLI gives for the same
// sources on disk. The parity run (TypeScript 5.9.2, the one a browser runs) compares the two;
// the CLI itself runs on TypeScript 7, as a separate process. The default run (TypeScript 7)
// checks that compileSource refuses to run there.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

import { compileSource } from "../src/compileSource.ts";
import { scratchProject } from "./support/scratch.ts";
import type { ScratchProject } from "./support/scratch.ts";

const packageDir = join(import.meta.dirname, "..");
const cli = join(packageDir, "src", "cli.ts");
const types = readFileSync(join(packageDir, "src", "upstream", "Types.ts"), "utf8");
const parity = process.env["GRATOS_FACADE"] === "ts5";

const MODELS = `import { Effect, Stream } from "effect";
import type { Int } from "gratos";

/** @gqlEnum */
export enum Status {
  OPEN = "OPEN",
  CLOSED = "CLOSED",
}

/** A user. @gqlType */
export class User {
  /** @gqlField */
  name: string = "";
  /** @gqlField */
  age: Int = 0;
  /** @gqlField */
  status: Status = Status.OPEN;
  /** @gqlField */
  greeting(): Effect.Effect<string> {
    return Effect.succeed(\`Hello, \${this.name}\`);
  }
}

/** @gqlQueryField */
export function me(): User {
  return new User();
}

/** @gqlSubscriptionField */
export function ticks(): Stream.Stream<Int> {
  return Stream.make(1, 2, 3);
}
`;

const COMPILER_OPTIONS = {
  target: "esnext",
  module: "nodenext",
  moduleResolution: "nodenext",
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  allowImportingTsExtensions: true,
};

const projects: Array<ScratchProject> = [];
afterAll(() => {
  for (const project of projects) {
    project.remove();
  }
});

/** Runs the CLI (TypeScript 7) on `models.ts` with `config` as its `gratos` key. */
const cliRun = (models: string, config: unknown, generated: ReadonlyArray<string>) => {
  const project = scratchProject("compile", {
    "models.ts": models,
    "tsconfig.json": JSON.stringify({
      compilerOptions: COMPILER_OPTIONS,
      include: ["models.ts"],
      gratos: config,
    }),
  });
  projects.push(project);
  const run = spawnSync(process.execPath, [cli, "--tsconfig", project.path("tsconfig.json")], {
    cwd: project.dir,
    encoding: "utf8",
  });
  return {
    ...run,
    // The CLI colours its diagnostics; compileSource's are plain.
    stderr: stripVTControlCharacters(run.stderr),
    files:
      run.status === 0
        ? generated.map((path) => ({ path, content: readFileSync(project.path(path), "utf8") }))
        : [],
  };
};

describe.runIf(parity)("compileSource, on TypeScript 5.9.2", () => {
  it.each([
    ["the defaults", {}, ["schema.graphql", "schema.ts"]],
    ["tsClientEnums", { tsClientEnums: "./enums.ts" }, ["schema.graphql", "schema.ts", "enums.ts"]],
    ["nullableByDefault: false", { nullableByDefault: false }, ["schema.graphql", "schema.ts"]],
  ] as const)("writes the CLI's files with %s", (_name, config, generated) => {
    const expected = cliRun(MODELS, config, generated);
    expect(expected.status, expected.stderr).toBe(0);
    const result = compileSource({ files: { "models.ts": MODELS }, config, types });
    expect(result).toEqual({ _tag: "Compiled", files: expected.files, warnings: [] });
  });

  it("gives the CLI's message for a Gratos error", () => {
    const models = `/** @gqlType */\nexport class User {\n  /** @gqlField */\n  friend: Friend;\n}\n`;
    const expected = cliRun(models, {}, []);
    expect(expected.status).toBe(1);
    const result = compileSource({ files: { "models.ts": models }, types });
    expect(result._tag).toBe("Failed");
    const message = result._tag === "Failed" ? result.message : "";
    expect(message).toContain("models.ts:4:11");
    expect(expected.stderr).toContain(message.trim());
  });

  it("gives the CLI's config error for an invalid config", () => {
    const config = { nullableByDefault: "yes" };
    const expected = cliRun(MODELS, config, []);
    expect(expected.status).toBe(1);
    const result = compileSource({ files: { "models.ts": MODELS }, config, types });
    expect(result._tag).toBe("Failed");
    const message = result._tag === "Failed" ? result.message : "";
    // The CLI names the tsconfig's absolute path; compileSource calls it tsconfig.json.
    const reason = message.slice(message.indexOf("`: ") + 3);
    expect(message.startsWith("Gratos: Could not use `tsconfig.json`: ")).toBe(true);
    expect(expected.stderr).toContain(reason.trim());
  });

  it("reads a file named with a leading ./ as the same file", () => {
    const plain = compileSource({ files: { "models.ts": MODELS }, types });
    expect(plain._tag).toBe("Compiled");
    expect(compileSource({ files: { "./models.ts": MODELS }, types })).toEqual(plain);
  });

  it("passes an experimental option's warning on", () => {
    const result = compileSource({
      files: { "models.ts": MODELS },
      config: { EXPERIMENTAL__emitMetadata: true },
      types,
    });
    expect(result._tag === "Compiled" ? result.warnings : []).toEqual([
      "Gratos: The `EXPERIMENTAL__emitMetadata` option is experimental and will be renamed or removed in a future release.",
    ]);
  });
});

describe.skipIf(parity)("compileSource, on TypeScript 7", () => {
  it("refuses to run", () => {
    expect(() => compileSource({ files: { "models.ts": MODELS }, types })).toThrow(
      /runs on TypeScript 5\.9 .*not 7\./,
    );
  });
});
