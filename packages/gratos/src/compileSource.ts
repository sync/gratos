// gratos/compile's implementation (its API and contract: src/compileApi.ts). It compiles sources
// held in memory through the CLI's own steps: the `gratos` key decoded by decodeGratsConfig, the
// engine's buildSchemaAndDocResultWithHost, and the files printed by outputs() (src/outputs.ts).
//
// A browser has no `ts.sys`, so nothing here reads it: the compiler host and the diagnostics'
// format host are written out below. The program has no lib files (`noLib`): the engine reads
// Gratos' types by name, and does not report TypeScript's own errors unless the config asks for
// them. The one declaration file a source needs is gratos' Types.ts, as the module `gratos`.
import { posix } from "node:path";

import { Result } from "effect";

import {
  createSourceFile,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  version,
} from "#typescript";
import type { CompilerHost, CompilerOptions, FormatDiagnosticsHost } from "#typescript";

import type {
  CompileInput,
  CompileResult,
  compileSource as declaredCompileSource,
} from "./compileApi.ts";
import { decodeGratsConfig } from "./effect/config.ts";
import { outputs } from "./outputs.ts";
import { buildSchemaAndDocResultWithHost } from "./upstream/lib.ts";
import { ReportableDiagnostics } from "./upstream/utils/DiagnosticError.ts";

/** Where the sources live in the in-memory file system. */
const ROOT = "/playground";
const CONFIG_PATH = `${ROOT}/tsconfig.json`;
const TYPES_PACKAGE = `${ROOT}/node_modules/gratos`;

const COMPILER_OPTIONS: CompilerOptions = {
  noLib: true,
  noEmit: true,
  strict: true,
  target: ScriptTarget.ESNext,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
};

/** Paths as the diagnostics print them: relative to the sources, as the CLI's are to its cwd. */
const formatHost: FormatDiagnosticsHost = {
  getCanonicalFileName: (path) => path,
  getCurrentDirectory: () => ROOT,
  getNewLine: () => "\n",
};

const compilerHost = (files: ReadonlyMap<string, string>): CompilerHost => ({
  getSourceFile: (fileName, languageVersion) => {
    const text = files.get(fileName);
    // setParentNodes: the engine reads JSDoc through parents.
    return text === undefined ? undefined : createSourceFile(fileName, text, languageVersion, true);
  },
  getDefaultLibFileName: () => `${ROOT}/lib.d.ts`,
  writeFile: () => {},
  getCurrentDirectory: () => ROOT,
  getCanonicalFileName: (fileName) => fileName,
  useCaseSensitiveFileNames: () => true,
  getNewLine: () => "\n",
  fileExists: (fileName) => files.has(fileName),
  readFile: (fileName) => files.get(fileName),
  directoryExists: (directory) =>
    [...files.keys()].some((file) => file.startsWith(`${directory}/`)),
  getDirectories: () => [],
});

export const compileSource: typeof declaredCompileSource = (input: CompileInput): CompileResult => {
  if (!version.startsWith("5.9.")) {
    throw new Error(
      `gratos/compile runs on TypeScript 5.9 (the #typescript facade's src/ts/ts5.js), not ${version}: alias #typescript to it.`,
    );
  }
  const decoded = decodeGratsConfig(JSON.stringify({ gratos: input.config ?? {} }));
  if (Result.isFailure(decoded)) {
    return {
      _tag: "Failed",
      message: `Gratos: Could not use \`tsconfig.json\`: ${decoded.failure}`,
    };
  }
  const { config, warnings } = decoded.success;
  const sources = Object.entries(input.files).map(
    // Normalized (`./models.ts` is `models.ts`) and POSIX, as TypeScript looks files up. It runs
    // in the browser bundle (where `node:path` is pathe) and in the tests, on macOS and Linux.
    ([name, text]) => [posix.resolve(ROOT, name), text] as const,
  );
  const files = new Map<string, string>([
    ...sources,
    [`${TYPES_PACKAGE}/package.json`, JSON.stringify({ name: "gratos", types: "index.ts" })],
    [`${TYPES_PACKAGE}/index.ts`, input.types],
  ]);
  const result = buildSchemaAndDocResultWithHost(
    {
      options: COMPILER_OPTIONS,
      fileNames: sources.map(([path]) => path),
      errors: [],
      raw: { grats: config },
    },
    compilerHost(files),
  );
  if (result.kind === "ERROR") {
    return {
      _tag: "Failed",
      message: new ReportableDiagnostics(formatHost, result.err).formatDiagnosticsWithContext(),
    };
  }
  return {
    _tag: "Compiled",
    files: outputs(CONFIG_PATH, config, result.value).map((file) => ({
      path: posix.relative(ROOT, file.path),
      content: file.content,
    })),
    warnings,
  };
};
