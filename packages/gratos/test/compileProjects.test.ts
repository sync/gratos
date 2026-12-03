// gratos/compile/projects (src/compileProjects.ts, workspace-only): several projects generated or
// checked in a row, in process, sharing one tsgo session per blanking mode, give each project
// what its own CLI run would: the files it writes, a stale file's failure, and TypeScript's type
// errors only for a config that asks for them, whatever the order of the configs.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { API } from "typescript/unstable/sync";
import { afterAll, describe, expect, it, vi } from "vitest";

import { runProjects } from "../src/compileProjects.ts";
import { tsgoProcess } from "../src/ts/session.ts";

import { scratchProject, smokeCopy } from "./support/scratch.ts";
import type { ScratchProject } from "./support/scratch.ts";

const smokeDir = join(import.meta.dirname, "smoke");
const committedSdl = readFileSync(join(smokeDir, "schema.graphql"), "utf8");
const committedTs = readFileSync(join(smokeDir, "schema.ts"), "utf8");

const projects: Array<ScratchProject> = [];
afterAll(() => {
  for (const project of projects) {
    project.remove();
  }
});

/** A copy of the smoke project; `reportTypeErrors` turns on reportTypeScriptTypeErrors. */
const copy = (name: string, { reportTypeErrors = false, typeError = false } = {}) => {
  const project = smokeCopy(name);
  projects.push(project);
  if (reportTypeErrors) {
    // The smoke tsconfig has comments: the key goes in as text.
    const tsconfig = readFileSync(project.path("tsconfig.json"), "utf8");
    expect(tsconfig).toContain('"gratos": {');
    writeFileSync(
      project.path("tsconfig.json"),
      tsconfig.replace('"gratos": {', '"gratos": {\n    "reportTypeScriptTypeErrors": true,'),
    );
  }
  if (typeError) {
    appendFileSync(project.path("models/Order.ts"), '\nexport const notANumber: number = "x";\n');
  }
  return project;
};

const TYPE_ERROR = "Type 'string' is not assignable to type 'number'.";

describe("runProjects", () => {
  it("writes each project's files, and reports type errors only where its config asks", async () => {
    const plain = copy("projects-plain");
    const reporting = copy("projects-reporting", { reportTypeErrors: true, typeError: true });
    const quiet = copy("projects-quiet", { typeError: true });
    const reportingAgain = copy("projects-again", { reportTypeErrors: true, typeError: true });
    const reportingClean = copy("projects-clean", { reportTypeErrors: true });
    const runs = await runProjects(
      [plain, reporting, quiet, reportingAgain, reportingClean].map((project) =>
        project.path("tsconfig.json"),
      ),
      { check: false },
    );
    // A config that asks for type errors and has none builds, on a session that loads its
    // third-party code in full (a blanking one would leave its imports without types).
    expect(runs.map((run) => run.failed)).toEqual([false, true, false, true, false]);
    // The projects that build write what the CLI writes for the smoke project.
    for (const project of [plain, quiet]) {
      expect(readFileSync(project.path("schema.graphql"), "utf8")).toBe(committedSdl);
      expect(readFileSync(project.path("schema.ts"), "utf8")).toBe(committedTs);
    }
    expect(runs[0]?.output).toContain(`Gratos: Wrote \`${plain.path("schema.graphql")}\`.`);
    // A type error fails the configs that ask for TypeScript's errors, before and after one
    // that does not (its session blanks third-party code, and reports no type error).
    expect(runs[1]?.output).toContain(TYPE_ERROR);
    expect(runs[3]?.output).toContain(TYPE_ERROR);
    expect(runs[2]?.output).not.toContain(TYPE_ERROR);
  });

  it("checks without writing: up to date, or stale with the CLI's message", async () => {
    const fresh = copy("projects-fresh");
    const stale = copy("projects-stale");
    const tsconfigs = [fresh, stale].map((project) => project.path("tsconfig.json"));
    await runProjects(tsconfigs, { check: false });
    writeFileSync(stale.path("schema.ts"), `${committedTs}// edited\n`);
    const runs = await runProjects(tsconfigs, { check: true });
    expect(runs[0]).toEqual({
      tsconfig: tsconfigs[0],
      failed: false,
      output: "Gratos: `schema.graphql` is up to date.\nGratos: `schema.ts` is up to date.",
    });
    expect(runs[1]?.failed).toBe(true);
    expect(runs[1]?.output).toContain("schema.ts");
    // Nothing was written: the stale file is still the edited one.
    expect(readFileSync(stale.path("schema.ts"), "utf8")).toBe(`${committedTs}// edited\n`);
  });

  it("sees a file an earlier project wrote, as separate CLI runs do", async () => {
    // Project a references b (so a's program loads b's file list), and writes its schema.ts into
    // b's directory, where b's `include` matches it. Its header holds a query field, so b's
    // schema gets that field once b sees the file. tsgo's invalidateAll does not list a created
    // file again, so b must not reuse the session that listed its directory before a wrote it.
    const compilerOptions = {
      strict: true,
      target: "es2022",
      module: "nodenext",
      composite: true,
      types: [],
      skipLibCheck: true,
    };
    const layout = (name: string) => {
      const root = scratchProject(name, {
        "a/models.ts":
          '/** @gqlQueryField */\nexport function fromA(): string {\n  return "a";\n}\n',
        "a/tsconfig.json": JSON.stringify({
          compilerOptions,
          include: ["*.ts"],
          references: [{ path: "../b" }],
          gratos: {
            tsSchema: "../b/fromA.ts",
            tsSchemaHeader:
              '/** @gqlQueryField */\nexport function generated(): string {\n  return "g";\n}',
          },
        }),
        "b/models.ts":
          '/** @gqlQueryField */\nexport function fromB(): string {\n  return "b";\n}\n',
        "b/tsconfig.json": JSON.stringify({ compilerOptions, include: ["*.ts"], gratos: {} }),
      });
      projects.push(root);
      return { a: root.path("a/tsconfig.json"), b: root.path("b/tsconfig.json"), root };
    };
    // Each project in its own run, as two CLI runs.
    const apart = layout("projects-apart");
    await runProjects([apart.a], { check: false });
    await runProjects([apart.b], { check: false });
    const expected = readFileSync(apart.root.path("b/schema.graphql"), "utf8");
    expect(expected).toContain("generated: String");
    // Both in one run.
    const together = layout("projects-together");
    const runs = await runProjects([together.a, together.b], { check: false });
    expect(runs.map((run) => run.failed)).toEqual([false, false]);
    expect(readFileSync(together.root.path("b/schema.graphql"), "utf8")).toBe(expected);
  });

  it("gives the next project a new session when one dies", async () => {
    const tsconfigs = ["projects-dies-1", "projects-dies-2", "projects-dies-3"].map((name) =>
      copy(name).path("tsconfig.json"),
    );
    await runProjects(tsconfigs, { check: false });
    // The tsgo process is killed as the second project opens.
    const update: API["updateSnapshot"] = API.prototype.updateSnapshot;
    let opens = 0;
    const spy = vi.spyOn(API.prototype, "updateSnapshot").mockImplementation(function (
      this: API,
      ...args: Parameters<API["updateSnapshot"]>
    ) {
      opens += 1;
      if (opens === 2) {
        tsgoProcess(this)?.kill("SIGKILL");
      }
      // oxlint-disable-next-line typescript/no-unsafe-return -- the original method, typed by API.
      return update.call(this, ...args);
    });
    try {
      const runs = await runProjects(tsconfigs, { check: true });
      expect(runs.map((run) => run.failed)).toEqual([false, true, false]);
    } finally {
      spy.mockRestore();
    }
  });
});
