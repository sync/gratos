// The schema fixture suites' shared parts (test/upstreamFixtures.test.ts, effectFixtures.test.ts,
// fixtureWording.test.ts): a vitest port of upstream Grats v0.0.36 src/tests/test.ts (MIT). The
// transformer follows upstream closely, so the committed `.expected.md` snapshots stay the source
// of truth. The suites are in several files so that vitest runs them on several workers.
import { join } from "node:path";

import { Schema } from "effect";
import { print, specifiedScalarTypes } from "graphql";
import {
  createCompilerHost,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  version as tsVersion,
} from "#typescript";

import { codegen } from "../../src/upstream/codegen/schemaCodegen.ts";
import { validateGratsOptions } from "../../src/upstream/gratsConfig.ts";
import type { ParsedCommandLineGrats } from "../../src/upstream/gratsConfig.ts";
import { buildSchemaAndDocResultWithHost } from "../../src/upstream/lib.ts";
import { applySDLHeader, applyTypeScriptHeader } from "../../src/upstream/printSchema.ts";
import { ReportableDiagnostics } from "../../src/upstream/utils/DiagnosticError.ts";
import { withUnchangedFiles } from "../../src/ts/session.ts";

import { sourceFileCache } from "./cachedHost.ts";
import type { TransformerResult } from "./fixtureRunner.ts";
import { Markdown } from "./Markdown.ts";

const testDir = join(import.meta.dirname, "..");
export const packageDir = join(testDir, "..");
export const typesFile = join(packageDir, "src", "upstream", "Types.ts");
export const fixturesDir = join(testDir, "fixtures");
export const configFixturesDir = join(testDir, "configParserFixtures");
export const integrationFixturesDir = join(testDir, "integrationFixtures");
/** Gratos's own schema fixtures (not vendored): TypeScript 7 port regressions and per-version variants. */
export const ts7FixturesDir = join(testDir, "ts7Fixtures");
/** Gratos's Effect-aware compiler fixtures (not vendored): Effect.Effect, Stream.Stream, codegen markers. */
export const effectFixturesDir = join(testDir, "effectFixtures");

/** One parse of each file that cannot change during the run, shared by every fixture's program. */
export const cachedHost = sourceFileCache([typesFile]);

/**
 * The compiler options every fixture program gets, set explicitly instead of each TypeScript's
 * `{}` defaults (TypeScript 5's ES5/CommonJS/node10/non-strict, which TypeScript 7 rejects or
 * changes). They are the options both TypeScripts support (docs/plan.html M2): `preserve` +
 * `bundler` keeps upstream's extensionless relative imports resolving.
 */
export const FIXTURE_COMPILER_OPTIONS = {
  target: ScriptTarget.ES2022,
  module: ModuleKind.Preserve,
  moduleResolution: ModuleResolutionKind.Bundler,
  strict: true,
};

/** Upstream's snapshots name the library `grats`; Gratos defaults `libraryImport` to `gratos`. */
export const UPSTREAM_LIBRARY_IMPORT = "grats";

export const ok = (value: Markdown): TransformerResult => ({ kind: "OK", value });
export const err = (error: Markdown | string): TransformerResult => ({ kind: "ERROR", err: error });
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A fixture may start with `// {…}`: compiler config overrides plus an optional `tsVersion` gate. */
const FixtureHeader = Schema.Struct({ tsVersion: Schema.optional(Schema.String) });
const decodeFixtureHeader = Schema.decodeUnknownSync(FixtureHeader);
const headerJsonOf = (code: string): string | null => {
  const firstLine = code.split("\n")[0] ?? "";
  return firstLine.startsWith("// {") ? firstLine.slice(3) : null;
};
const tsVersionGateOf = (code: string): string | undefined => {
  const json = headerJsonOf(code);
  return json === null ? undefined : decodeFixtureHeader(JSON.parse(json)).tsVersion;
};
const ConfigOverrides = Schema.Record(Schema.String, Schema.Unknown);
const decodeConfigOverrides = Schema.decodeUnknownSync(ConfigOverrides);
/** The header's compiler config overrides, without the test-only `tsVersion` key. */
export const configOverridesOf = (code: string) => {
  const json = headerJsonOf(code);
  return decodeConfigOverrides(
    json === null
      ? {}
      : JSON.parse(json, (key: string, value: unknown) =>
          key === "tsVersion" ? undefined : value,
        ),
  );
};

const parseVersion = (version: string): Array<number> => version.split(".").map(Number);
const compareVersions = (a: Array<number>, b: Array<number>): number => {
  for (let i = 0; i < 3; i++) {
    const delta = (a[i] ?? 0) - (b[i] ?? 0);
    if (delta !== 0) {
      return delta;
    }
  }
  return 0;
};
/** Upstream gates a few fixtures with `semver.satisfies(ts.version, range)`; they only use `X` and `<=X`. */
const satisfiesTsVersion = (range: string): boolean => {
  const current = parseVersion(tsVersion);
  return range.startsWith("<=")
    ? compareVersions(current, parseVersion(range.slice(2))) <= 0
    : compareVersions(current, parseVersion(range)) === 0;
};

/** Why a fixture's `tsVersion` gate excludes the current TypeScript, if it does. */
export const tsVersionSkipReason = (code: string): string | undefined => {
  const gate = tsVersionGateOf(code);
  return gate === undefined || satisfiesTsVersion(gate)
    ? undefined
    : `gated to TypeScript ${gate}, running ${tsVersion}`;
};

/**
 * A `<name>.ts<major>.ts` fixture is a per-TypeScript-version variant of an upstream fixture: it
 * runs only on that TypeScript major, with that version's snapshot.
 */
const VARIANT_PATTERN = /\.ts(\d+)\.ts$/;
export const variantSkipReason = (fileName: string): string | undefined => {
  const major = VARIANT_PATTERN.exec(fileName)?.[1];
  return major === undefined || major === tsVersion.split(".")[0]
    ? undefined
    : `TypeScript ${major} variant, running ${tsVersion}`;
};

/**
 * Diagnostics print paths relative to the working directory. Upstream ran from its repo root with
 * fixtures in src/tests/; here they live in test/, so map the prefix back to keep the snapshots.
 */
const toUpstreamPaths = (text: string): string =>
  text.replaceAll(
    /(^|\s)test\/(fixtures|integrationFixtures|configParserFixtures)\//g,
    "$1src/tests/$2/",
  );

/** Upstream's schema fixture transformer: SDL and generated TypeScript, or the error report. */
export const schemaFixtureTransformer =
  (dir: string) =>
  (code: string, fileName: string): TransformerResult => {
    const config = {
      nullableByDefault: true,
      schemaHeader: null,
      tsSchemaHeader: null,
      libraryImport: UPSTREAM_LIBRARY_IMPORT,
      ...configOverridesOf(code),
    };

    let parsedOptions: ParsedCommandLineGrats;
    try {
      const parsedOptionsResult = validateGratsOptions({
        options: { ...FIXTURE_COMPILER_OPTIONS },
        raw: { grats: config },
        errors: [],
        fileNames: [join(dir, fileName), typesFile],
      });
      if (parsedOptionsResult.kind === "ERROR") {
        return err(
          formatDiagnosticsWithContext(
            code,
            ReportableDiagnostics.fromDiagnostics(parsedOptionsResult.err),
          ),
        );
      }
      parsedOptions = parsedOptionsResult.value;
    } catch (error) {
      return err(messageOf(error));
    }

    // setParentNodes is needed for finding JSDoc.
    const compilerHost = cachedHost(createCompilerHost(parsedOptions.options, true));
    // Nothing writes a file a schema fixture's program reads while the suites run.
    const schemaResult = withUnchangedFiles(() =>
      buildSchemaAndDocResultWithHost(parsedOptions, compilerHost),
    );
    if (schemaResult.kind === "ERROR") {
      return err(
        formatDiagnosticsWithContext(code, ReportableDiagnostics.fromDiagnostics(schemaResult.err)),
      );
    }
    const { schema, doc, resolvers } = schemaResult.value;

    // Run codegen here to make sure it doesn't throw.
    const executableSchema = applyTypeScriptHeader(
      parsedOptions.raw.grats,
      codegen(schema, resolvers, parsedOptions.raw.grats, join(dir, fileName)),
    );

    const docSansDirectives = {
      ...doc,
      definitions: doc.definitions.filter(
        (def) =>
          def.kind !== "ScalarTypeDefinition" ||
          !specifiedScalarTypes.some((scalar) => scalar.name === def.name.value),
      ),
    };
    const sdl = applySDLHeader(parsedOptions.raw.grats, print(docSansDirectives));

    const markdown = new Markdown();
    markdown.addHeader(3, "SDL");
    markdown.addCodeBlock(sdl, "graphql");
    markdown.addHeader(3, "TypeScript");
    markdown.addCodeBlock(executableSchema, "ts");
    return ok(markdown);
  };

/**
 * TypeScript's bundled lib files live in a different, platform-specific package per TypeScript
 * (`@typescript/typescript-darwin-arm64` on TypeScript 7), so their paths are printed as
 * `<typescript>/lib/…`. No upstream snapshot mentions a lib file.
 */
const toPortableLibPaths = (text: string): string =>
  text.replaceAll(/\S*\/lib\/(lib\.[\w.]+\.d\.ts)/g, "<typescript>/lib/$1");

export function formatDiagnosticsWithContext(
  _code: string,
  diagnostics: ReportableDiagnostics,
): Markdown {
  const markdown = new Markdown();
  markdown.addHeader(3, "Error Report");
  markdown.addCodeBlock(
    toPortableLibPaths(toUpstreamPaths(diagnostics.formatDiagnosticsWithContext())),
    "text",
  );
  return markdown;
}
