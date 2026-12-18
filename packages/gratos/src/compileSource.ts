// gratos/compile's implementation (its API and contract: src/compileApi.ts). It compiles sources
// held in memory through the CLI's own steps: the `gratos` key decoded by decodeGratsConfig, the
// engine's buildSchemaAndDocResultWithHost, and the files printed by outputs() (src/outputs.ts).
//
// A browser has no `ts.sys`, so nothing here reads it: the compiler host and the diagnostics'
// format host are written out below. The program has no lib files (`noLib`): the engine reads
// Gratos' types by name, and does not report TypeScript's own errors unless the config asks for
// them. The one declaration file a source needs is gratos' Types.ts, as the module `gratos`.
import { posix } from "node:path";

import * as Result from "effect/Result";

import {
  createSourceFile,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
} from "typescript-baseline";
import type {
  CompilerHost as TypeScript5Host,
  CompilerOptions,
  FormatDiagnosticsHost,
  SourceFile,
} from "typescript-baseline";

import { version } from "#typescript";
import type { CompilerHost } from "#typescript";

import type {
  CompileInput,
  CompileResult,
  compileSource as declaredCompileSource,
} from "./compileApi.ts";
import { decodeGratsConfig } from "./compiler/config/config.ts";
import { outputs } from "./outputs.ts";
import { buildSchemaAndDocResultWithHost } from "./compiler/lib.ts";
import { ReportableDiagnostics } from "./compiler/utils/DiagnosticError.ts";

/** Where the sources live in the in-memory file system. */
const ROOT = "/playground";
const CONFIG_PATH = `${ROOT}/tsconfig.json`;
const TYPES_PACKAGE = `${ROOT}/node_modules/gratos`;
const TYPES_FILE = `${TYPES_PACKAGE}/index.ts`;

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

/**
 * Gratos' Types.ts, parsed once for every compile that gives it the same text (docs/plan.html
 * "Faster everywhere", S4): the playground sends it with each keystroke's compile. A parsed file
 * is reused across programs as TypeScript's language service does.
 */
let typesFile:
  | { readonly text: string; readonly key: string; readonly file: SourceFile }
  | undefined;

const compilerHost = (files: ReadonlyMap<string, string>): CompilerHost & TypeScript5Host => ({
  // The facade's host is its options; the rest is what TypeScript 5.9.2 reads the sources through.
  options: COMPILER_OPTIONS,
  getSourceFile: (fileName, languageVersion) => {
    const text = files.get(fileName);
    if (text === undefined) {
      return undefined;
    }
    const key = JSON.stringify(languageVersion);
    if (fileName === TYPES_FILE && typesFile?.text === text && typesFile.key === key) {
      return typesFile.file;
    }
    // setParentNodes: the engine reads JSDoc through parents.
    const file = createSourceFile(fileName, text, languageVersion, true);
    if (fileName === TYPES_FILE) {
      typesFile = { text, key, file };
    }
    return file;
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
    [TYPES_FILE, input.types],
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
