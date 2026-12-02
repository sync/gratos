// A vitest port of upstream Grats v0.0.36 src/tests/test.ts (MIT): the three fixture suites
// (config parser, schema fixtures, integration fixtures). The transformers follow upstream
// closely, so the committed `.expected.md` snapshots stay the source of truth.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { Predicate, Result, Schema } from "effect";
import {
  buildASTSchema,
  graphql,
  GraphQLSchema,
  isSchema,
  print,
  printSchema,
  specifiedScalarTypes,
} from "graphql";
import {
  createCompilerHost,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  version as tsVersion,
} from "#typescript";
import { describe, expect, it, vi } from "vitest";

import { codegen } from "../src/upstream/codegen/schemaCodegen.ts";
import { validateGratsOptions } from "../src/upstream/gratsConfig.ts";
import type { ParsedCommandLineGrats } from "../src/upstream/gratsConfig.ts";
import { buildSchemaAndDocResult, buildSchemaAndDocResultWithHost } from "../src/upstream/lib.ts";
import {
  applySDLHeader,
  applyTypeScriptHeader,
  printEnumsModule,
} from "../src/upstream/printSchema.ts";
import { SEMANTIC_NON_NULL_DIRECTIVE } from "../src/upstream/publicDirectives.ts";
import { ReportableDiagnostics } from "../src/upstream/utils/DiagnosticError.ts";
import { decodeGratsConfig } from "../src/effect/config.ts";
import { GRATOS_WORDING, UPSTREAM_WORDING, withUpstreamWording } from "../src/effect/wording.ts";

import { defineFixtureSuite } from "./support/fixtureRunner.ts";
import type { TransformerResult } from "./support/fixtureRunner.ts";
import { Markdown } from "./support/Markdown.ts";

const packageDir = join(import.meta.dirname, "..");
const typesFile = join(packageDir, "src", "upstream", "Types.ts");
const fixturesDir = join(import.meta.dirname, "fixtures");
const configFixturesDir = join(import.meta.dirname, "configParserFixtures");
const integrationFixturesDir = join(import.meta.dirname, "integrationFixtures");
/** Gratos's own schema fixtures (not vendored): TypeScript 7 port regressions and per-version variants. */
const ts7FixturesDir = join(import.meta.dirname, "ts7Fixtures");
/** Gratos's Effect-aware compiler fixtures (not vendored): Effect.Effect, Stream.Stream, codegen markers. */
const effectFixturesDir = join(import.meta.dirname, "effectFixtures");

/**
 * The compiler options every fixture program gets, set explicitly instead of each TypeScript's
 * `{}` defaults (TypeScript 5's ES5/CommonJS/node10/non-strict, which TypeScript 7 rejects or
 * changes). They are the options both TypeScripts support (docs/plan.html M2): `preserve` +
 * `bundler` keeps upstream's extensionless relative imports resolving.
 */
const FIXTURE_COMPILER_OPTIONS = {
  target: ScriptTarget.ES2022,
  module: ModuleKind.Preserve,
  moduleResolution: ModuleResolutionKind.Bundler,
  strict: true,
};

/** Upstream's snapshots name the library `grats`; Gratos defaults `libraryImport` to `gratos`. */
const UPSTREAM_LIBRARY_IMPORT = "grats";

const ok = (value: Markdown): TransformerResult => ({ kind: "OK", value });
const err = (error: Markdown | string): TransformerResult => ({ kind: "ERROR", err: error });
const messageOf = (error: unknown): string =>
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
const configOverridesOf = (code: string) => {
  const json = headerJsonOf(code);
  return decodeConfigOverrides(
    json === null
      ? {}
      : JSON.parse(json, (key: string, value: unknown) =>
          key === "tsVersion" ? undefined : value,
        ),
  );
};

/** The modules a test integration fixture exports. */
const IntegrationServer = Schema.Struct({
  query: Schema.String,
  variables: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  schemaConfig: Schema.optional(Schema.Unknown),
});
const decodeIntegrationServer = Schema.decodeUnknownSync(IntegrationServer);
/** The generated schema.ts exports `getSchema(config?)`. */
type GetSchema = (config: unknown) => GraphQLSchema;
const isGetSchema = (value: unknown): value is GetSchema => Predicate.isFunction(value);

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
const tsVersionSkipReason = (code: string): string | undefined => {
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
const variantSkipReason = (fileName: string): string | undefined => {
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

defineFixtureSuite({
  name: "configParserFixtures",
  fixturesDir: configFixturesDir,
  testFilePattern: /\.json$/,
  ignoreFilePattern: null,
  transformer: (code) => {
    const config: unknown = JSON.parse(code);
    const warnings: Array<string> = [];
    const warn = vi.spyOn(globalThis.console, "warn").mockImplementation((message: string) => {
      warnings.push(message);
    });
    let parsed: ParsedCommandLineGrats;
    try {
      const parsedResult = validateGratsOptions({
        options: {},
        raw: { grats: config },
        errors: [],
        fileNames: [],
      });
      if (parsedResult.kind === "ERROR") {
        return err(
          formatDiagnosticsWithContext(
            code,
            ReportableDiagnostics.fromDiagnostics(parsedResult.err),
          ),
        );
      }
      parsed = parsedResult.value;
    } catch (error) {
      return err(messageOf(error));
    } finally {
      warn.mockRestore();
    }

    const markdown = new Markdown();
    markdown.addHeader(3, "Parsed Config");
    markdown.addCodeBlock(JSON.stringify(parsed.raw.grats, null, 2), "json");
    if (warnings.length > 0) {
      markdown.addHeader(3, "Warnings");
      markdown.addCodeBlock(warnings.join("\n"), "text");
    }
    return ok(markdown);
  },
});

/** Upstream's schema fixture transformer: SDL and generated TypeScript, or the error report. */
const schemaFixtureTransformer =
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
    const compilerHost = createCompilerHost(parsedOptions.options, true);
    const schemaResult = buildSchemaAndDocResultWithHost(parsedOptions, compilerHost);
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

defineFixtureSuite({
  name: "fixtures",
  fixturesDir,
  testFilePattern: /\.ts$/,
  ignoreFilePattern: null,
  skipReason: tsVersionSkipReason,
  // Vendored snapshots quote upstream's messages: build them with upstream's wording.
  transformer: (code, fileName) =>
    withUpstreamWording(() => schemaFixtureTransformer(fixturesDir)(code, fileName)),
});

defineFixtureSuite({
  name: "ts7Fixtures",
  fixturesDir: ts7FixturesDir,
  testFilePattern: /\.ts$/,
  ignoreFilePattern: /^README\.md$/,
  skipReason: (code, fileName) => tsVersionSkipReason(code) ?? variantSkipReason(fileName),
  transformer: schemaFixtureTransformer(ts7FixturesDir),
});

defineFixtureSuite({
  name: "effectFixtures",
  fixturesDir: effectFixturesDir,
  testFilePattern: /\.ts$/,
  ignoreFilePattern: /^README\.md$/,
  skipReason: tsVersionSkipReason,
  transformer: schemaFixtureTransformer(effectFixturesDir),
});

defineFixtureSuite({
  name: "integrationFixtures",
  fixturesDir: integrationFixturesDir,
  testFilePattern: /index.ts$/,
  ignoreFilePattern: /(schema)|(enums).ts$/,
  transformer: async (code, fileName) => {
    const config = {
      nullableByDefault: true,
      importModuleSpecifierEnding: ".js",
      libraryImport: UPSTREAM_LIBRARY_IMPORT,
      ...configOverridesOf(code),
    };
    const filePath = join(integrationFixturesDir, fileName);
    const schemaPath = join(dirname(filePath), "schema.ts");

    // A vendored suite: its synchronous build runs with upstream's wording (see the fixtures suite).
    const { doc } = withUpstreamWording(() => {
      const parsedOptionsResult = validateGratsOptions({
        options: {
          ...FIXTURE_COMPILER_OPTIONS,
          rootDir: packageDir,
          outDir: "dist",
          configFilePath: "tsconfig.json",
        },
        raw: { grats: config },
        errors: [],
        fileNames: [filePath, typesFile],
      });
      if (parsedOptionsResult.kind === "ERROR") {
        throw new Error(
          ReportableDiagnostics.fromDiagnostics(
            parsedOptionsResult.err,
          ).formatDiagnosticsWithContext(),
        );
      }
      const parsedOptions = parsedOptionsResult.value;
      const schemaResult = buildSchemaAndDocResult(parsedOptions);
      if (schemaResult.kind === "ERROR") {
        throw new Error(
          ReportableDiagnostics.fromDiagnostics(schemaResult.err).formatDiagnosticsWithContext(),
        );
      }
      const { schema, doc, resolvers } = schemaResult.value;

      writeFileSync(schemaPath, codegen(schema, resolvers, parsedOptions.raw.grats, schemaPath));
      const enumsFile = parsedOptions.raw.grats.tsClientEnums;
      if (enumsFile !== null) {
        const enumsPath = join(dirname(filePath), enumsFile);
        writeFileSync(enumsPath, printEnumsModule(schema, parsedOptions.raw.grats, enumsPath));
      }
      return { doc };
    });

    const server = decodeIntegrationServer(await import(filePath));
    const schemaModule: unknown = await import(schemaPath);
    if (!Predicate.hasProperty(schemaModule, "getSchema") || !isGetSchema(schemaModule.getSchema)) {
      throw new Error(`Expected \`${schemaPath}\` to export getSchema()`);
    }
    const actualSchema: unknown = schemaModule.getSchema(server.schemaConfig);
    if (!isSchema(actualSchema)) {
      throw new Error(`\`${schemaPath}\` getSchema() did not return a GraphQLSchema`);
    }
    const schemaDiff = compareSchemas(actualSchema, buildASTSchema(doc));
    if (schemaDiff !== null) {
      throw new Error(`The codegen schema does not match the SDL schema.\n${schemaDiff}`);
    }

    const data = await graphql({
      schema: actualSchema,
      source: server.query,
      variableValues: server.variables,
    });
    const markdown = new Markdown();
    markdown.addHeader(3, "Query Result");
    markdown.addCodeBlock(JSON.stringify(data, null, 2), "json");
    return ok(markdown);
  },
});

const printSDLWithoutSemanticNonNull = (schema: GraphQLSchema): string =>
  printSchema(
    new GraphQLSchema({
      ...schema.toConfig(),
      directives: schema
        .getDirectives()
        .filter((directive) => directive.name !== SEMANTIC_NON_NULL_DIRECTIVE),
    }),
  );

/** Returns null if the schemas print the same, otherwise a diff. */
const compareSchemas = (actual: GraphQLSchema, expected: GraphQLSchema): string | null => {
  const actualSDL = printSDLWithoutSemanticNonNull(actual);
  const expectedSDL = printSDLWithoutSemanticNonNull(expected);
  return actualSDL === expectedSDL
    ? null
    : `--- SDL schema\n${expectedSDL}\n--- codegen schema\n${actualSDL}`;
};

/**
 * TypeScript's bundled lib files live in a different, platform-specific package per TypeScript
 * (`@typescript/typescript-darwin-arm64` on TypeScript 7), so their paths are printed as
 * `<typescript>/lib/…`. No upstream snapshot mentions a lib file.
 */
const toPortableLibPaths = (text: string): string =>
  text.replaceAll(/\S*\/lib\/(lib\.[\w.]+\.d\.ts)/g, "<typescript>/lib/$1");

function formatDiagnosticsWithContext(_code: string, diagnostics: ReportableDiagnostics): Markdown {
  const markdown = new Markdown();
  markdown.addHeader(3, "Error Report");
  markdown.addCodeBlock(
    toPortableLibPaths(toUpstreamPaths(diagnostics.formatDiagnosticsWithContext())),
    "text",
  );
  return markdown;
}

/** A diagnostic's text: its message chain and related information, flattened. */
const messagesOf = (diagnostic: {
  readonly messageText: string | DiagnosticChain;
  readonly relatedInformation?: ReadonlyArray<{ readonly messageText: string | DiagnosticChain }>;
}): Array<string> => {
  const chain = (text: string | DiagnosticChain): Array<string> =>
    typeof text === "string"
      ? [text]
      : [text.messageText, ...(text.next ?? []).flatMap((next) => chain(next))];
  return [
    ...chain(diagnostic.messageText),
    ...(diagnostic.relatedInformation ?? []).flatMap((related) => chain(related.messageText)),
  ];
};
interface DiagnosticChain {
  readonly messageText: string;
  readonly next?: ReadonlyArray<DiagnosticChain> | undefined;
}

/** What a shipped message may never say: upstream's name, its site or its repository. */
const UPSTREAM_WORDS = /\bGrats\b|grats\.capt\.dev|captbaritone/;

/**
 * Every message a schema or integration fixture builds, vendored or Gratos', under Gratos'
 * wording and the default libraryImport: the diagnostics' own text, never the formatted report,
 * which quotes fixture source such as `GratsContext`. A throw (an invariant) counts too.
 */
const shippedMessagesOf = (path: string, code: string): Array<string> => {
  const overrides = { nullableByDefault: true, ...configOverridesOf(code) };
  const parsed = validateGratsOptions({
    options: { ...FIXTURE_COMPILER_OPTIONS },
    raw: { grats: overrides },
    errors: [],
    fileNames: [path, typesFile],
  });
  if (parsed.kind === "ERROR") {
    // The vendored validator's messages ("Unknown Grats config option") are not shipped: users'
    // configs go through decodeGratsConfig, whose rejection is the message they see.
    const decoded = decodeGratsConfig(JSON.stringify({ gratos: overrides }));
    return Result.isFailure(decoded) ? [decoded.failure] : ["decodeGratsConfig accepted it"];
  }
  try {
    const result = buildSchemaAndDocResultWithHost(
      parsed.value,
      createCompilerHost(parsed.value.options, true),
    );
    return result.kind === "ERROR" ? result.err.flatMap(messagesOf) : [];
  } catch (error) {
    return [messageOf(error)];
  }
};

describe("Gratos' wording on every fixture", () => {
  // The fixtures that report errors, as their snapshots show: a fixture that builds reports no
  // message (the integration fixtures all build), so building it again would check nothing.
  const files = [fixturesDir, ts7FixturesDir, effectFixturesDir].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => join(dir, file))
      .filter((path) => {
        const expected = `${path}.expected.md`;
        return existsSync(expected) && readFileSync(expected, "utf8").includes("### Error Report");
      }),
  );

  // The wording does not depend on TypeScript: one run is enough, and TypeScript 5's (the parity
  // run, vitest.parity.config.ts) builds every fixture several times slower.
  it.skipIf(!tsVersion.startsWith("7."))(
    "builds every fixture's messages without upstream's words",
    () => {
      const found: Array<string> = [];
      let messages = 0;
      for (const path of files) {
        const code = readFileSync(path, "utf8");
        if (tsVersionSkipReason(code) !== undefined || variantSkipReason(path) !== undefined) {
          continue;
        }
        for (const message of shippedMessagesOf(path, code)) {
          messages++;
          if (UPSTREAM_WORDS.test(message)) {
            found.push(`${path}: ${message}`);
          }
        }
      }
      // The sweep reaches the vendored messages that named Grats (hundreds of diagnostics).
      expect(files.length).toBeGreaterThan(200);
      expect(messages).toBeGreaterThan(200);
      expect(found).toEqual([]);
    },
    // One build per fixture that reports errors: slower than one fixture's test on a CI runner.
    300_000,
  );

  it("names Gratos where the same fixture under upstream's wording names Grats", () => {
    const path = join(fixturesDir, "comments", "lineCommentWrongCasing.invalid.ts");
    const code = readFileSync(path, "utf8");
    const ours = shippedMessagesOf(path, code).join("\n");
    const theirs = withUpstreamWording(() => shippedMessagesOf(path, code)).join("\n");
    expect(theirs).toMatch(/\bGrats\b/);
    expect(ours).toBe(
      theirs
        .replaceAll(/\bGrats\b/g, "Gratos")
        .replaceAll(UPSTREAM_WORDING.docs.commentSyntax, GRATOS_WORDING.docs.commentSyntax),
    );
  });
});
