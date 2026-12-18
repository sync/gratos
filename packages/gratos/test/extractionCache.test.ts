// Regression tests for the per-SourceFile extraction cache and linear invalid-comment scan.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { printSchema } from "graphql";
import { afterAll, describe, expect, it } from "vitest";

import { createProgram, getParsedCommandLineOfConfigFile, sys } from "#typescript";
import type { ParsedCommandLine } from "#typescript";

import { DEFAULT_GRATS_CONFIG } from "../src/compiler/config/config.ts";
import { withUpstreamWording } from "../src/compiler/wording.ts";
import { withParseSession } from "../src/ts/program.ts";
import { closeDefaultSessions, defaultSession } from "../src/ts/session.ts";
import { buildSchemaAndDocResult } from "../src/compiler/lib.ts";
import { extractSnapshotsFromProgram } from "../src/compiler/transforms/snapshotsFromProgram.ts";
import { traverseJSDocTags } from "../src/compiler/utils/JSDoc.ts";

const directories: Array<string> = [];

const project = (files: Record<string, string>): string => {
  const directory = mkdtempSync(join(tmpdir(), "gratos-extract-cache-"));
  directories.push(directory);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), text);
  }
  return directory;
};

const parse = (tsconfigPath: string): ParsedCommandLine => {
  const parsed = getParsedCommandLineOfConfigFile(tsconfigPath, undefined, {
    ...sys,
    onUnRecoverableConfigFileDiagnostic: () => {},
  });
  if (parsed === undefined) {
    throw new Error(`Failed to parse ${tsconfigPath}`);
  }
  return parsed;
};

afterAll(() => {
  closeDefaultSessions();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("per-SourceFile extraction cache", () => {
  it("reflects edits to a source file on warm rebuilds while keeping unchanged SourceFile identity", () => {
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "sibling.ts": [
        "/** @gqlType */",
        "export interface Tag {",
        "  /** @gqlField */",
        "  label: string;",
        "}",
      ].join("\n"),
      "model.ts": [
        "/** @gqlType */",
        "export interface User {",
        "  /** @gqlField */",
        "  name: string;",
        "}",
        "/** @gqlQueryField */",
        'export function user(): User { return { name: "Ada" }; }',
      ].join("\n"),
    });
    const configPath = join(directory, "tsconfig.json");
    const session = defaultSession(true);
    const firstParsed = withParseSession(session, () => parse(configPath));
    const firstProgram = createProgram(firstParsed.fileNames, firstParsed.options);
    const firstModelFile = firstProgram.getSourceFile(join(directory, "model.ts"));
    const firstSiblingFile = firstProgram.getSourceFile(join(directory, "sibling.ts"));
    expect(firstModelFile).toBeDefined();
    expect(firstSiblingFile).toBeDefined();

    const first = buildSchemaAndDocResult({
      ...firstParsed,
      raw: { grats: DEFAULT_GRATS_CONFIG },
    });
    expect(first.kind).toBe("OK");
    if (first.kind === "OK") {
      expect(printSchema(first.value.schema)).not.toContain("email");
    }

    writeFileSync(
      join(directory, "model.ts"),
      [
        "/** @gqlType */",
        "export interface User {",
        "  /** @gqlField */",
        "  name: string;",
        "  /** @gqlField */",
        "  email: string;",
        "}",
        "/** @gqlQueryField */",
        'export function user(): User { return { name: "Ada", email: "a@b.c" }; }',
      ].join("\n"),
    );

    const secondParsed = withParseSession(session, () => parse(configPath));
    const secondProgram = createProgram(secondParsed.fileNames, secondParsed.options);
    const secondModelFile = secondProgram.getSourceFile(join(directory, "model.ts"));
    const secondSiblingFile = secondProgram.getSourceFile(join(directory, "sibling.ts"));
    // Unchanged file retains exact SourceFile identity (cache hit); edited file gets a new one.
    expect(secondSiblingFile).toBe(firstSiblingFile);
    expect(secondModelFile).not.toBe(firstModelFile);

    const second = buildSchemaAndDocResult({
      ...secondParsed,
      raw: { grats: DEFAULT_GRATS_CONFIG },
    });
    expect(second.kind).toBe("OK");
    if (second.kind === "OK") {
      expect(printSchema(second.value.schema)).toContain("email: String");
    }
  });

  it.each([
    ["valid field", "/** @gqlQueryField */\nexport function ok(): string { return 'ok'; }", "OK"],
    [
      "invalid input",
      "/** @gqlInput @oneOf */\nexport type Filter = { a: string } | { b: string };",
      "ERROR",
    ],
  ])("reuses extraction across header changes for a %s", (_name, code, kind) => {
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "model.ts": code,
    });
    const parsed = parse(join(directory, "tsconfig.json"));
    const program = createProgram(parsed.fileNames, parsed.options);
    const extract = (grats: typeof DEFAULT_GRATS_CONFIG) =>
      extractSnapshotsFromProgram(program, { ...parsed, raw: { grats } });
    const headers = {
      ...DEFAULT_GRATS_CONFIG,
      schemaHeader: "# Custom",
      tsSchemaHeader: null,
      tsClientEnumsHeader: "// Custom",
    };
    const first = extract(DEFAULT_GRATS_CONFIG);
    const second = extract(headers);
    expect(first.kind).toBe(kind);
    expect(second).toEqual(first);
    if (first.kind === "OK" && second.kind === "OK") {
      expect(second.value[0]).toBe(first.value[0]);
    }
    if (first.kind === "ERROR" && second.kind === "ERROR") {
      expect(second.err[0]).toBe(first.err[0]);
      const upstream = withUpstreamWording(() => extract(headers));
      expect(upstream.kind).toBe("ERROR");
      if (upstream.kind === "ERROR") {
        expect(upstream.err[0].messageText).toContain("Grats");
        expect(second.err[0].messageText).toContain("Gratos");
      }
    }
  });

  it("keys cached extraction by tsClientEnums, libraryImport, and wording on the same SourceFile", () => {
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "enum.ts": [
        "/** @gqlEnum */",
        'type Status = "OPEN" | "CLOSED";',
        "/** @gqlQueryField */",
        'export function status(): Status { return "OPEN"; }',
      ].join("\n"),
    });
    const parsed = parse(join(directory, "tsconfig.json"));
    const enumProgramBefore = createProgram(parsed.fileNames, parsed.options);
    const enumSourceFileBefore = enumProgramBefore.getSourceFile(join(directory, "enum.ts"));
    expect(enumSourceFileBefore).toBeDefined();

    // Without tsClientEnums, a non-exported enum is allowed.
    const withoutEnums = buildSchemaAndDocResult({
      ...parsed,
      raw: { grats: { ...DEFAULT_GRATS_CONFIG, tsClientEnums: null } },
    });
    expect(withoutEnums.kind).toBe("OK");

    // Enabling tsClientEnums on the exact same program/SourceFile must miss the cache and report
    // that the enum must be exported.
    const enumProgramAfter = createProgram(parsed.fileNames, parsed.options);
    expect(enumProgramAfter.getSourceFile(join(directory, "enum.ts"))).toBe(enumSourceFileBefore);
    const withEnums = buildSchemaAndDocResult({
      ...parsed,
      raw: { grats: { ...DEFAULT_GRATS_CONFIG, tsClientEnums: "./enums.ts" } },
    });
    expect(withEnums.kind).toBe("ERROR");

    // Changing libraryImport and wording on a file with a diagnostic must produce distinct messages.
    const infoDir = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "info.ts": [
        "/** @gqlInfo */",
        "export interface BadInfo { a: string; }",
        "/** @gqlQueryField */",
        'export function ok(): string { return "ok"; }',
      ].join("\n"),
    });
    const infoParsed = parse(join(infoDir, "tsconfig.json"));
    const infoSourceFile = createProgram(infoParsed.fileNames, infoParsed.options).getSourceFile(
      join(infoDir, "info.ts"),
    );
    expect(infoSourceFile).toBeDefined();

    const gratosResult = buildSchemaAndDocResult({
      ...infoParsed,
      raw: { grats: { ...DEFAULT_GRATS_CONFIG, libraryImport: "gratos" } },
    });
    expect(gratosResult.kind).toBe("ERROR");
    if (gratosResult.kind === "ERROR") {
      expect(String(gratosResult.err[0]?.messageText)).toContain("gratos");
    }

    expect(
      createProgram(infoParsed.fileNames, infoParsed.options).getSourceFile(
        join(infoDir, "info.ts"),
      ),
    ).toBe(infoSourceFile);
    const customImportResult = buildSchemaAndDocResult({
      ...infoParsed,
      raw: { grats: { ...DEFAULT_GRATS_CONFIG, libraryImport: "custom-lib" } },
    });
    expect(customImportResult.kind).toBe("ERROR");
    if (customImportResult.kind === "ERROR") {
      expect(String(customImportResult.err[0]?.messageText)).toContain("custom-lib");
    }

    const oneOfDir = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "input.ts": [
        "/** @gqlInput @oneOf */",
        "export type Filter = { a: string } | { b: string };",
        "/** @gqlQueryField */",
        'export function ok(f: Filter): string { return "ok"; }',
      ].join("\n"),
    });
    const oneOfParsed = parse(join(oneOfDir, "tsconfig.json"));
    const oneOfSourceFile = createProgram(oneOfParsed.fileNames, oneOfParsed.options).getSourceFile(
      join(oneOfDir, "input.ts"),
    );
    expect(oneOfSourceFile).toBeDefined();

    const gratosWording = buildSchemaAndDocResult({
      ...oneOfParsed,
      raw: { grats: DEFAULT_GRATS_CONFIG },
    });
    expect(
      createProgram(oneOfParsed.fileNames, oneOfParsed.options).getSourceFile(
        join(oneOfDir, "input.ts"),
      ),
    ).toBe(oneOfSourceFile);
    const upstreamWording = withUpstreamWording(() =>
      buildSchemaAndDocResult({
        ...oneOfParsed,
        raw: { grats: DEFAULT_GRATS_CONFIG },
      }),
    );
    expect(gratosWording.kind).toBe("ERROR");
    expect(upstreamWording.kind).toBe("ERROR");
    if (gratosWording.kind === "ERROR" && upstreamWording.kind === "ERROR") {
      expect(String(gratosWording.err[0]?.messageText)).toContain("Gratos");
      expect(String(upstreamWording.err[0]?.messageText)).toContain("Grats");
    }
  });
});

describe("traverseJSDocTags subtree pruning", () => {
  it("visits VariableStatement tags, parameter-level tags, and real tags beside template literals", () => {
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "tags.ts": [
        "/** @gqlQueryField */",
        'export const f = (): string => "hi";',
        "",
        "/** @gqlQueryField */",
        "export function greet(",
        "  /** @deprecated use title */",
        "  args: { name: string },",
        "): string {",
        "  const fake = `/** @gqlField */`;",
        "  return fake + args.name;",
        "}",
        "",
        "/** @gqlType */",
        "export interface Box {",
        "  /** @gqlField */",
        "  value: string;",
        "}",
        "/** @gqlQueryField */",
        'export function box(): Box { return { value: "v" }; }',
      ].join("\n"),
    });
    const parsed = parse(join(directory, "tsconfig.json"));
    const program = createProgram(parsed.fileNames, parsed.options);
    const sourceFile = program.getSourceFile(join(directory, "tags.ts"));
    expect(sourceFile).toBeDefined();
    if (sourceFile === undefined) {
      return;
    }
    // Each tag with the first line of the node it is attributed to (the Extractor dispatches on it).
    const visitedTags: Array<readonly [string, string]> = [];
    traverseJSDocTags(sourceFile, (node, tag) => {
      const text = sourceFile.text
        .slice(node.pos, node.end)
        .replace(/^\s*\/\*\*[\s\S]*?\*\/\s*/, "");
      const firstLine = text.split("\n")[0] ?? "";
      visitedTags.push([tag.tagName.text, firstLine]);
    });
    expect(visitedTags).toEqual([
      ["gqlQueryField", 'export const f = (): string => "hi";'],
      ["gqlQueryField", "export function greet("],
      ["deprecated", "args: { name: string }"],
      ["gqlType", "export interface Box {"],
      ["gqlField", "value: string;"],
      ["gqlQueryField", 'export function box(): Box { return { value: "v" }; }'],
    ]);

    const result = buildSchemaAndDocResult({
      ...parsed,
      raw: { grats: DEFAULT_GRATS_CONFIG },
    });
    expect(result.kind).toBe("OK");
    if (result.kind === "OK") {
      const sdl = printSchema(result.value.schema);
      expect(sdl).toContain("f: String");
      expect(sdl).toContain("greet(name: String!): String");
      expect(sdl).toContain("value: String");
    }
  });
});

describe("detectInvalidComments linear fast path", () => {
  it("reports a trailing invalid comment even after many valid JSDoc comments", () => {
    const fields = Array.from(
      { length: 50 },
      (_, i) => `  /** @gqlField */\n  f${i}: string;`,
    ).join("\n");
    const directory = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "many.ts": [
        "/** @gqlType */",
        "export interface Many {",
        fields,
        "}",
        "/** @gqlQueryField */",
        "export function many(): Many { throw new Error(); }",
        "// @gqlField",
        "export const stray = 1;",
      ].join("\n"),
    });
    const result = buildSchemaAndDocResult({
      ...parse(join(directory, "tsconfig.json")),
      raw: { grats: DEFAULT_GRATS_CONFIG },
    });
    expect(result.kind).toBe("ERROR");
    if (result.kind === "ERROR") {
      expect(String(result.err[0]?.messageText)).toContain("line (`//`) comment");
    }
  });
});
