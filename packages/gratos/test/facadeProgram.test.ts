// The TypeScript 7 facade's programs and config reading on real tsconfigs in temporary
// directories: program reuse, edits between parses, config diagnostics and byte order marks.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { afterAll, describe, expect, it } from "vitest";
import { printSchema } from "graphql";
import type { Node } from "typescript/unstable/ast";
import { isIdentifier, isNumericLiteral } from "typescript/unstable/ast";

import { getParsedCommandLineOfConfigFile as parseConfigFile, sys } from "#typescript";

import { DEFAULT_GRATS_CONFIG } from "../src/effect/config.ts";
import { formatDiagnosticsWithColorAndContext } from "../src/ts/diagnostics.ts";
import type { Diagnostic } from "../src/ts/diagnostics.ts";
import { createProgram, getParsedCommandLineOfConfigFile } from "../src/ts/program.ts";
import type { FacadeProgram } from "../src/ts/program.ts";
import { closeDefaultSessions, withUnchangedFiles } from "../src/ts/session.ts";
import { buildSchemaAndDocResult } from "../src/upstream/lib.ts";

const directories: Array<string> = [];

/** A temporary directory holding `files`; returns its path. */
const project = (files: Record<string, string>): string => {
  const directory = mkdtempSync(join(tmpdir(), "gratos-facade-"));
  directories.push(directory);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), text);
  }
  return directory;
};

/** Whether a tsconfig whose `key` asks for TypeScript type errors still blanks third-party code. */
const blanksThirdPartyWith = (key: string): boolean => {
  const directory = project({
    "tsconfig.json": JSON.stringify({ [key]: { reportTypeScriptTypeErrors: true } }),
    "a.ts": "export const a = 1;\n",
  });
  return getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json")).program.session
    .blankThirdParty;
};

afterAll(() => {
  closeDefaultSessions();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A strict tsconfig, optionally with other compiler options. */
const tsconfig = (
  compilerOptions: {
    readonly target?: string;
    readonly noImplicitAny?: boolean;
    readonly paths?: Readonly<Record<string, ReadonlyArray<string>>>;
  } = {},
): string => JSON.stringify({ compilerOptions: { strict: true, ...compilerOptions } }, null, 2);

const sourceFileNames = (program: FacadeProgram): Array<string> =>
  program.getSourceFiles().map((sourceFile) => sourceFile.fileName);

const optionsDiagnosticCodes = (program: FacadeProgram): Array<number> =>
  program.getOptionsDiagnostics().map((diagnostic) => diagnostic.code);

const allDiagnosticCodes = (program: FacadeProgram): Array<number> =>
  [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ].map((diagnostic) => diagnostic.code);

const format = (diagnostics: ReadonlyArray<Diagnostic>, directory: string): string =>
  stripVTControlCharacters(
    formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => directory,
      getCanonicalFileName: (fileName) => fileName,
      getNewLine: () => "\n",
    }),
  );

describe("createProgram with the options of a parsed config", () => {
  it("reuses the parsed config's program for the same roots and options", () => {
    const directory = project({ "tsconfig.json": tsconfig(), "a.ts": "export const a = 1;\n" });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(createProgram(parsed.fileNames, parsed.options)).toBe(parsed.program);
  });

  it("loads only the given roots when they are fewer than the config's", () => {
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const f = (x) => x;\n",
      "b.ts": "export const b = 2;\n",
    });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(sourceFileNames(parsed.program)).toEqual([
      join(directory, "a.ts"),
      join(directory, "b.ts"),
    ]);

    const program = createProgram([join(directory, "a.ts")], parsed.options);
    expect(sourceFileNames(program)).toEqual([join(directory, "a.ts")]);
    // The config's options still apply: strict reports the implicit any.
    expect(program.getSemanticDiagnostics().map((diagnostic) => diagnostic.code)).toEqual([7006]);
  });

  it("reopens the parsed config after another project was opened", () => {
    const first = project({ "tsconfig.json": tsconfig(), "a.ts": "export const a = 1;\n" });
    const second = project({ "tsconfig.json": tsconfig(), "b.ts": "export const b = 2;\n" });
    const parsed = getParsedCommandLineOfConfigFile(join(first, "tsconfig.json"));
    getParsedCommandLineOfConfigFile(join(second, "tsconfig.json"));

    const program = createProgram(parsed.fileNames, parsed.options);
    expect(sourceFileNames(program)).toEqual([join(first, "a.ts")]);
    expect(program.getSemanticDiagnostics()).toEqual([]);
  });

  it("applies options the caller changed", () => {
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const f = (x) => x;\n",
    });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    const program = createProgram(parsed.fileNames, { ...parsed.options, noImplicitAny: false });
    expect(program.getSemanticDiagnostics()).toEqual([]);
  });

  it("loads only the remaining roots after the caller removed some from the parsed file names", () => {
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const a = 1;\n",
      "b.ts": "export const b = 2;\n",
    });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    parsed.fileNames.splice(1);

    const program = createProgram(parsed.fileNames, parsed.options);
    expect(sourceFileNames(program)).toEqual([join(directory, "a.ts")]);
  });

  it("keeps the config's rootDir and outDir when the caller changes the roots", () => {
    const directory = project({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, rootDir: "./src", outDir: "./dist" },
        include: ["src"],
      }),
      "src/a.ts": "export const a = 1;\n",
      "outside.ts": "export const o = 2;\n",
    });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(allDiagnosticCodes(parsed.program)).toEqual([]);

    const program = createProgram(
      [...parsed.fileNames, join(directory, "outside.ts")],
      parsed.options,
    );
    expect(program.getCompilerOptions()["rootDir"]).toBe(join(directory, "src"));
    expect(program.getCompilerOptions()["outDir"]).toBe(join(directory, "dist"));
    // As in TypeScript 5, a root outside rootDir is an error (TS6059).
    expect(allDiagnosticCodes(program)).toContain(6059);
  });

  it("keeps relative path aliases of a nested tsconfig when the caller adds one", () => {
    // TypeScript resolves the aliases against the nested tsconfig's directory, not the current
    // directory, where the facade's virtual tsconfig lives.
    const root = project({
      "nested/tsconfig.json": tsconfig({ paths: { "@a/*": ["./src/a/*"] } }),
      "nested/src/a/x.ts": "export const a = 1;\n",
      "nested/src/b/y.ts": "export const b = 2;\n",
      "nested/src/main.ts":
        'import { a } from "@a/x";\nimport { b } from "@b/y";\nexport const m = a + b;\n',
    });
    const parsed = getParsedCommandLineOfConfigFile(join(root, "nested", "tsconfig.json"));
    expect(parsed.options["paths"]).toEqual({ "@a/*": ["./src/a/*"] });
    const program = createProgram(parsed.fileNames, {
      ...parsed.options,
      paths: { "@a/*": ["./src/a/*"], "@b/*": ["./src/b/*"] },
    });
    expect(program.getSemanticDiagnostics()).toEqual([]);
  });
  it("builds what the caller passed after the config was edited and parsed again", () => {
    // TypeScript 5's createProgram honors its arguments; a later parse must not leak into them.
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const f = (x) => x;\n",
    });
    const configPath = join(directory, "tsconfig.json");
    const first = getParsedCommandLineOfConfigFile(configPath);
    writeFileSync(configPath, tsconfig({ noImplicitAny: false }));
    writeFileSync(join(directory, "b.ts"), "export const b = 1;\n");
    getParsedCommandLineOfConfigFile(configPath);

    const program = createProgram(first.fileNames, first.options);
    expect(sourceFileNames(program).filter((name) => name.startsWith(directory))).toEqual([
      join(directory, "a.ts"),
    ]);
    expect(program.getSemanticDiagnostics().map((diagnostic) => diagnostic.code)).toEqual([7006]);
  });

  it("builds fewer roots with the caller's options after the config was edited and parsed again", () => {
    // Only the roots changed, so every option must still come from the caller, not from the
    // tsconfig as it now is on disk.
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const f = (x) => x;\n",
      "b.ts": "export const b = 2;\n",
    });
    const configPath = join(directory, "tsconfig.json");
    const first = getParsedCommandLineOfConfigFile(configPath);
    expect(first.options["strict"]).toBe(true);
    writeFileSync(configPath, JSON.stringify({ compilerOptions: { strict: false } }));
    expect(getParsedCommandLineOfConfigFile(configPath).options["strict"]).toBe(false);

    const program = createProgram([join(directory, "a.ts")], first.options);
    expect(sourceFileNames(program)).toEqual([join(directory, "a.ts")]);
    expect(program.getCompilerOptions()["strict"]).toBe(true);
    expect(program.getSemanticDiagnostics().map((diagnostic) => diagnostic.code)).toEqual([7006]);
  });

  it("keeps a wildcard alias substitution unnormalized until TypeScript expands it", () => {
    const root = project({
      // "@s/a/b" expands to ./lib/a/b/../x, which is ./lib/a/x. Normalizing first would turn
      // the substitution into ./lib/x, a different file.
      "nested/tsconfig.json": tsconfig({ paths: { "@s/*": ["./lib/*/../x"] } }),
      "nested/lib/a/x.ts": "export const s = 1;\n",
      "nested/src/main.ts": 'import { s } from "@s/a/b";\nexport const m = s;\n',
    });
    const parsed = getParsedCommandLineOfConfigFile(join(root, "nested", "tsconfig.json"));
    expect(parsed.program.getSemanticDiagnostics()).toEqual([]);
    // A clone is not the parsed object, so every option goes through the tsconfig conversion.
    const program = createProgram(parsed.fileNames, { ...parsed.options });
    expect(program.getSemanticDiagnostics()).toEqual([]);
  });

  it("still rejects a bare alias substitution without baseUrl when the options are changed", () => {
    const root = project({
      "nested/tsconfig.json": tsconfig({ paths: { "@s": ["src/shared"] } }),
      "nested/src/shared.ts": "export const s = 1;\n",
    });
    const parsed = getParsedCommandLineOfConfigFile(join(root, "nested", "tsconfig.json"));
    expect(optionsDiagnosticCodes(parsed.program)).toContain(5090);
    expect(
      optionsDiagnosticCodes(createProgram(parsed.fileNames, { ...parsed.options })),
    ).toContain(5090);
  });
  it("finds the config's own node_modules/@types when it builds from saved options", () => {
    // TypeScript looks up `types` in node_modules/@types beside the tsconfig, so a program
    // rebuilt from the options of a nested config must keep that directory.
    const root = project({
      "nested/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, types: ["foo"] } }),
      "nested/node_modules/@types/foo/index.d.ts": "declare const fooGlobal: number;\n",
      "nested/a.ts": "export const a = fooGlobal;\n",
    });
    const configPath = join(root, "nested", "tsconfig.json");
    const first = getParsedCommandLineOfConfigFile(configPath);
    // Whatever the original parse reports (the CLI's fast loading blanks third-party
    // declarations), the rebuilt program must report the same, and never TS2688 for `foo`.
    const expected = allDiagnosticCodes(first.program);
    getParsedCommandLineOfConfigFile(configPath);
    const program = createProgram(first.fileNames, first.options);
    expect(allDiagnosticCodes(program)).toEqual(expected);
    expect(allDiagnosticCodes(program)).not.toContain(2688);
  });

  it("rebases '.', '..' and backslash alias substitutions as TypeScript does without baseUrl", () => {
    const root = project({
      "nested/tsconfig.json": tsconfig({
        paths: { "@root": ["."], "@up/*": ["../shared/*"], "@win/*": [String.raw`.\win\*`] },
      }),
      "nested/index.ts": "export const r = 1;\n",
      "shared/s.ts": "export const s = 2;\n",
      "nested/win/w.ts": "export const w = 3;\n",
      "nested/main.ts":
        'import { r } from "@root";\nimport { s } from "@up/s";\nimport { w } from "@win/w";\nexport const m = r + s + w;\n',
    });
    const parsed = getParsedCommandLineOfConfigFile(join(root, "nested", "tsconfig.json"));
    expect(allDiagnosticCodes(parsed.program)).toEqual([]);
    // A clone is not the parsed object, so every option goes through the tsconfig conversion.
    expect(allDiagnosticCodes(createProgram(parsed.fileNames, { ...parsed.options }))).toEqual([]);
  });
});

describe("createProgram on the default session", () => {
  // TypeScript 5's createProgram(rootNames, options), as the vendored engine calls it: a virtual
  // project on the process-wide session, which every open after the first invalidates.
  const options = { strict: true };

  it("sees a file edited since the last program", () => {
    const directory = project({ "a.ts": "export const a = 1;\n" });
    const fileName = join(directory, "a.ts");
    expect(createProgram([fileName], options).getSourceFile(fileName)?.text).toBe(
      "export const a = 1;\n",
    );
    writeFileSync(fileName, "export const a = 2;\n");
    expect(createProgram([fileName], options).getSourceFile(fileName)?.text).toBe(
      "export const a = 2;\n",
    );
  });

  it("keeps the files it read only within withUnchangedFiles, which only the fixture tests use", () => {
    const directory = project({ "a.ts": "export const a = 1;\n" });
    const fileName = join(directory, "a.ts");
    createProgram([fileName], options);
    writeFileSync(fileName, "export const a = 2;\n");
    // The switch is for runs that write no file a program reads: an edit is not seen.
    expect(
      withUnchangedFiles(() => createProgram([fileName], options).getSourceFile(fileName)?.text),
    ).toBe("export const a = 1;\n");
    // Outside it, the next open invalidates again.
    expect(createProgram([fileName], options).getSourceFile(fileName)?.text).toBe(
      "export const a = 2;\n",
    );
  });
});

describe("getParsedCommandLineOfConfigFile", () => {
  it("sees a source file edited since the config was last parsed", () => {
    const directory = project({ "tsconfig.json": tsconfig(), "a.ts": "export const a = 1;\n" });
    const configPath = join(directory, "tsconfig.json");
    const fileName = join(directory, "a.ts");
    expect(getParsedCommandLineOfConfigFile(configPath).program.getSourceFile(fileName)?.text).toBe(
      "export const a = 1;\n",
    );

    writeFileSync(fileName, "export const a = 2;\n");
    expect(getParsedCommandLineOfConfigFile(configPath).program.getSourceFile(fileName)?.text).toBe(
      "export const a = 2;\n",
    );
  });

  it("applies compiler options edited since the config was last parsed", () => {
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const f = (x) => x;\n",
    });
    const configPath = join(directory, "tsconfig.json");
    const codes = (): Array<number> =>
      getParsedCommandLineOfConfigFile(configPath)
        .program.getSemanticDiagnostics()
        .map((diagnostic) => diagnostic.code);
    expect(codes()).toEqual([7006]);

    writeFileSync(configPath, tsconfig({ noImplicitAny: false }));
    expect(codes()).toEqual([]);
    expect(getParsedCommandLineOfConfigFile(configPath).options["noImplicitAny"]).toBe(false);
  });

  it("finds root files created or deleted since the config was last parsed", () => {
    const directory = project({ "tsconfig.json": tsconfig(), "a.ts": "export const a = 1;\n" });
    const configPath = join(directory, "tsconfig.json");
    expect(getParsedCommandLineOfConfigFile(configPath).fileNames).toEqual([
      join(directory, "a.ts"),
    ]);

    writeFileSync(join(directory, "b.ts"), "export const b = 2;\n");
    const added = getParsedCommandLineOfConfigFile(configPath);
    expect(added.fileNames).toEqual([join(directory, "a.ts"), join(directory, "b.ts")]);
    expect(sourceFileNames(added.program)).toEqual([
      join(directory, "a.ts"),
      join(directory, "b.ts"),
    ]);

    unlinkSync(join(directory, "a.ts"));
    const deleted = getParsedCommandLineOfConfigFile(configPath);
    expect(deleted.fileNames).toEqual([join(directory, "b.ts")]);
    expect(sourceFileNames(deleted.program)).toEqual([join(directory, "b.ts")]);
  });

  it("loads a root file in full once its symlink points out of node_modules", () => {
    // A root file keeps its own path in the program, so it was blanked under that path while
    // the symlink pointed into node_modules.
    const text = "export const shared = 2;\n";
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
      "src/main.ts": "export const m = 1;\n",
      "node_modules/dep/shared.ts": "export const shared = 1;\n",
      "packages/dep/shared.ts": text,
    });
    const configPath = join(directory, "tsconfig.json");
    const link = join(directory, "src", "shared.ts");
    symlinkSync(join(directory, "node_modules", "dep", "shared.ts"), link);
    expect(sourceFileNames(getParsedCommandLineOfConfigFile(configPath).program)).toEqual([
      join(directory, "src", "main.ts"),
    ]);

    unlinkSync(link);
    symlinkSync(join(directory, "packages", "dep", "shared.ts"), link);
    const program = getParsedCommandLineOfConfigFile(configPath).program;
    expect(sourceFileNames(program)).toEqual([join(directory, "src", "main.ts"), link]);
    expect(program.getSourceFile(link)?.text).toBe(text);
  });

  it("loads a file in full once its symlink points out of node_modules, in the same session", () => {
    // No new parse: createProgram reopens the parsed config's session, whose earlier snapshot
    // blanked the file while the symlink pointed into node_modules.
    const text = "export const shared = 2;\n";
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
      "src/main.ts": "export const m = 1;\n",
      "node_modules/dep/shared.ts": "export const shared = 1;\n",
      "packages/dep/shared.ts": text,
    });
    const link = join(directory, "src", "shared.ts");
    symlinkSync(join(directory, "node_modules", "dep", "shared.ts"), link);
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(sourceFileNames(parsed.program)).toEqual([join(directory, "src", "main.ts")]);

    unlinkSync(link);
    symlinkSync(join(directory, "packages", "dep", "shared.ts"), link);
    const program = createProgram([link], parsed.options);
    expect(program.session).toBe(parsed.program.session);
    expect(sourceFileNames(program)).toEqual([link]);
    expect(program.getSourceFile(link)?.text).toBe(text);

    // And blanked again once it points back into node_modules.
    unlinkSync(link);
    symlinkSync(join(directory, "node_modules", "dep", "shared.ts"), link);
    const back = createProgram([link], parsed.options);
    expect(back.session).toBe(parsed.program.session);
    expect(sourceFileNames(back)).toEqual([]);
  });

  it("reports an invalid compiler option at its place in the tsconfig", () => {
    const text = tsconfig({ target: "es1" });
    const directory = project({ "tsconfig.json": text, "a.ts": "export const a = 1;\n" });
    const configPath = join(directory, "tsconfig.json");
    const { errors } = getParsedCommandLineOfConfigFile(configPath);

    expect(errors).toHaveLength(1);
    expect(errors[0]?.file?.fileName).toBe(configPath);
    expect(errors[0]?.start).toBe(text.indexOf('"es1"'));
    expect(errors[0]?.length).toBe('"es1"'.length);
    expect(format(errors, directory)).toMatch(
      /^tsconfig\.json:4:15 - error TS6046: Argument for '--target' option must be: .*\n\n4 {5}"target": "es1"\n {16}~{5}\n/,
    );
  });

  it("reports a tsconfig syntax error at its place instead of throwing", () => {
    const text =
      '{\n  "gratos": { "reportTypeScriptTypeErrors": true },\n  "compilerOptions" { "strict": true }\n}\n';
    const directory = project({ "tsconfig.json": text, "a.ts": "export const a = 1;\n" });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(parsed.errors.map((error) => error.code)).toEqual([1005]);
    expect(parsed.errors[0]?.start).toBe(text.indexOf('{ "strict"'));
    expect(format(parsed.errors, directory)).toBe(
      "tsconfig.json:3:21 - error TS1005: ':' expected.\n\n" +
        '3   "compilerOptions" { "strict": true }\n' +
        `${" ".repeat(22)}~\n`,
    );
    // The partial `gratos` key of a config with syntax errors is not read.
    expect(parsed.raw).toBeUndefined();
    expect(parsed.program.session.blankThirdParty).toBe(true);
  });

  it("reads reportTypeScriptTypeErrors from the gratos key, not the old grats key", () => {
    expect(blanksThirdPartyWith("gratos")).toBe(false);
    expect(blanksThirdPartyWith("grats")).toBe(true);
  });

  it("reads a tsconfig that starts with a byte order mark", () => {
    const directory = project({
      "tsconfig.json": `\uFEFF${JSON.stringify({ gratos: { tsSchema: "./schema.ts" } })}`,
      "a.ts": "export const a = 1;\n",
    });
    const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(parsed.errors).toEqual([]);
    expect(parsed.raw).toEqual({ gratos: { tsSchema: "./schema.ts" } });
    expect(parsed.fileNames).toEqual([join(directory, "a.ts")]);
  });

  for (const encoding of ["utf16le", "utf16be"] as const) {
    it(`reads a ${encoding} tsconfig with a byte order mark, as TypeScript 5 does`, () => {
      const text = JSON.stringify(
        { gratos: { tsSchema: "./schema.ts" }, compilerOptions: { target: "es1" } },
        null,
        2,
      );
      const bytes = Buffer.from(`\uFEFF${text}`, "utf16le");
      if (encoding === "utf16be") {
        bytes.swap16();
      }
      const directory = project({ "a.ts": "export const a = 1;\n" });
      writeFileSync(join(directory, "tsconfig.json"), bytes);
      const parsed = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
      expect(parsed.raw).toEqual({
        gratos: { tsSchema: "./schema.ts" },
        compilerOptions: { target: "es1" },
      });
      expect(parsed.fileNames).toEqual([join(directory, "a.ts")]);
      expect(parsed.errors.map((error) => error.code)).toEqual([6046]);
      expect(parsed.errors[0]?.start).toBe(text.indexOf('"es1"'));
      expect(format(parsed.errors, directory)).toMatch(
        /^tsconfig\.json:6:15 - error TS6046: .*\n\n6 {5}"target": "es1"\n {16}~{5}\n/,
      );
    });
  }

  it("places config diagnostics after a byte order mark as TypeScript 5 does", () => {
    const text = tsconfig({ target: "es1" });
    const directory = project({ "tsconfig.json": `\uFEFF${text}`, "a.ts": "" });
    const { errors } = getParsedCommandLineOfConfigFile(join(directory, "tsconfig.json"));
    expect(errors[0]?.start).toBe(text.indexOf('"es1"'));
    expect(format(errors, directory)).toContain("tsconfig.json:4:15 - error TS6046");
  });

  it("keeps an explicit bundled lib file in getSourceFiles() when noLib is true", () => {
    const probeDir = project({ "tsconfig.json": tsconfig(), "a.ts": "export const a = 1;\n" });
    const probe = getParsedCommandLineOfConfigFile(join(probeDir, "tsconfig.json")).program;
    const bundledLib = probe.project.program
      .getSourceFileNames()
      .find(
        (fileName) =>
          fileName.endsWith("lib.es5.d.ts") &&
          probe.project.program.getSourceFileMetadata(fileName)?.isDefaultLibrary === true,
      );
    expect(bundledLib).toBeDefined();
    if (bundledLib === undefined) {
      return;
    }
    // Under default libs, the bundled lib is omitted from getSourceFiles().
    expect(sourceFileNames(probe)).not.toContain(bundledLib);

    // Under noLib: true with the same bundled lib listed explicitly in files, tsgo marks
    // isDefaultLibrary: false, so getSourceFiles() must still return it.
    const noLibDir = project({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, noLib: true },
        files: ["./a.ts", bundledLib],
      }),
      "a.ts": "export const a = 1;\n",
    });
    const noLibProgram = getParsedCommandLineOfConfigFile(join(noLibDir, "tsconfig.json")).program;
    expect(noLibProgram.project.program.getSourceFileMetadata(bundledLib)?.isDefaultLibrary).toBe(
      false,
    );
    expect(sourceFileNames(noLibProgram)).toContain(bundledLib);
  });

  it("resolves batched symbol lookups across re-exports, renamed re-exports, and export *", () => {
    const directory = project({
      "tsconfig.json": tsconfig(),
      "models.ts": [
        "/** @gqlType */",
        "export interface Alpha {",
        "  /** @gqlField */",
        "  a: string;",
        "}",
        "/** @gqlType */",
        "export interface Beta {",
        "  /** @gqlField */",
        "  b: string;",
        "}",
        "/** @gqlType */",
        "export interface Gamma {",
        "  /** @gqlField */",
        "  g: string;",
        "}",
      ].join("\n"),
      "barrel.ts": [
        'export { Alpha } from "./models.ts";',
        'export { Beta as RenamedBeta } from "./models.ts";',
      ].join("\n"),
      "star.ts": 'export * from "./models.ts";\n',
      "query.ts": [
        'import type { Alpha, RenamedBeta } from "./barrel.ts";',
        'import type { Gamma } from "./star.ts";',
        "/** @gqlQueryField */",
        "export function alpha(): Alpha { return { a: 'x' }; }",
        "/** @gqlQueryField */",
        "export function beta(): RenamedBeta { return { b: 'y' }; }",
        "/** @gqlQueryField */",
        "export function gamma(): Gamma { return { g: 'z' }; }",
      ].join("\n"),
    });
    const parsed = parseConfigFile(join(directory, "tsconfig.json"), undefined, {
      ...sys,
      onUnRecoverableConfigFileDiagnostic: () => {},
    });
    expect(parsed).toBeDefined();
    if (parsed === undefined) {
      return;
    }
    const result = buildSchemaAndDocResult({
      ...parsed,
      raw: { grats: DEFAULT_GRATS_CONFIG },
    });
    expect(result.kind).toBe("OK");
    if (result.kind !== "OK") {
      return;
    }
    const sdl = printSchema(result.value.schema);
    expect(sdl).toContain("alpha: Alpha");
    expect(sdl).toContain("beta: Beta");
    expect(sdl).toContain("gamma: Gamma");
  });

  it("filters out a non-declaration replacement lib marked isDefaultLibrary by tsgo", () => {
    const directory = project({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, lib: ["es2022", "dom"], libReplacement: true },
        gratos: { reportTypeScriptTypeErrors: true },
      }),
      "node_modules/@typescript/lib-dom/package.json": JSON.stringify({
        name: "@typescript/lib-dom",
        version: "1.0.0",
        main: "index.ts",
      }),
      "node_modules/@typescript/lib-dom/index.ts": [
        "/** @gqlQueryField */",
        'export function fromReplacement(): string { return "nope"; }',
      ].join("\n"),
      "a.ts": ["/** @gqlQueryField */", 'export function ok(): string { return "ok"; }'].join("\n"),
    });
    const configPath = join(directory, "tsconfig.json");
    const facadeParsed = getParsedCommandLineOfConfigFile(configPath);
    const replacementFile = facadeParsed.program.project.program
      .getSourceFileNames()
      .find((fileName) => fileName.endsWith("@typescript/lib-dom/index.ts"));
    expect(replacementFile).toBeDefined();
    if (replacementFile === undefined) {
      return;
    }
    expect(
      facadeParsed.program.project.program.getSourceFileMetadata(replacementFile)?.isDefaultLibrary,
    ).toBe(true);
    expect(sourceFileNames(facadeParsed.program)).not.toContain(replacementFile);

    const parsed = parseConfigFile(configPath, undefined, {
      ...sys,
      onUnRecoverableConfigFileDiagnostic: () => {},
    });
    expect(parsed).toBeDefined();
    if (parsed === undefined) {
      return;
    }
    const result = buildSchemaAndDocResult({
      ...parsed,
      raw: { grats: { ...DEFAULT_GRATS_CONFIG, reportTypeScriptTypeErrors: true } },
    });
    expect(result.kind).toBe("OK");
    if (result.kind !== "OK") {
      return;
    }
    const sdl = printSchema(result.value.schema);
    expect(sdl).toContain("ok: String");
    expect(sdl).not.toContain("fromReplacement");
  });

  it("matches single getSymbolAtLocation calls across two files with a missing symbol in the middle", () => {
    const directory = project({
      "tsconfig.json": tsconfig(),
      "a.ts": "export const alpha = 1;\n",
      "b.ts": 'import { alpha } from "./a.ts";\nexport const beta = alpha + 2;\n',
    });
    const configPath = join(directory, "tsconfig.json");

    const collectNodes = (program: FacadeProgram): Array<Node> => {
      const fileA = program.getSourceFile(join(directory, "a.ts"));
      const fileB = program.getSourceFile(join(directory, "b.ts"));
      if (fileA === undefined || fileB === undefined) {
        throw new Error("Expected a.ts and b.ts in program");
      }
      let identA: Node | undefined;
      let missingNode: Node | undefined;
      let identB: Node | undefined;
      const walkA = (node: Node): void => {
        if (isIdentifier(node) && node.text === "alpha" && identA === undefined) {
          identA = node;
        }
        if (isNumericLiteral(node) && missingNode === undefined) {
          missingNode = node;
        }
        node.forEachChild(walkA);
      };
      const walkB = (node: Node): void => {
        if (isIdentifier(node) && node.text === "beta" && identB === undefined) {
          identB = node;
        }
        node.forEachChild(walkB);
      };
      walkA(fileA);
      walkB(fileB);
      if (identA === undefined || missingNode === undefined || identB === undefined) {
        throw new Error("Expected alpha, numeric literal, and beta nodes");
      }
      return [identA, missingNode, identB];
    };

    const batchedProgram = getParsedCommandLineOfConfigFile(configPath).program;
    const batchedNodes = collectNodes(batchedProgram);
    const batchedChecker = batchedProgram.getTypeChecker();
    batchedChecker.prefetchSymbolsAtLocations(batchedNodes);
    const batchedResults = batchedNodes.map((node) => {
      const symbol = batchedChecker.getSymbolAtLocation(node);
      return symbol === undefined
        ? undefined
        : { name: symbol.name, escapedName: symbol.escapedName, flags: symbol.flags };
    });

    // Fresh program with a separate un-prefetched checker using single getSymbolAtLocation calls.
    const singleProgram = getParsedCommandLineOfConfigFile(configPath).program;
    const singleNodes = collectNodes(singleProgram);
    const singleChecker = singleProgram.getTypeChecker();
    const singleResults = singleNodes.map((node) => {
      const symbol = singleChecker.getSymbolAtLocation(node);
      return symbol === undefined
        ? undefined
        : { name: symbol.name, escapedName: symbol.escapedName, flags: symbol.flags };
    });

    expect(batchedResults[0]?.name).toBe("alpha");
    expect(batchedResults[1]).toBeUndefined();
    expect(batchedResults[2]?.name).toBe("beta");
    expect(batchedResults).toEqual(singleResults);
  });
});
