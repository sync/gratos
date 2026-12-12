// The Gratos config, decoded with Schema (docs/plan.html M2/M3). The CLI reads the root tsconfig
// itself (TypeScript 7's config parser drops unknown keys) and takes the top-level `gratos` key
// of that file only, with no `extends` merging, as TypeScript 5's `raw` did. A `grats` key, the
// name before 0.4.0 (docs/plan.html, "Gratos names"), is an error that says to rename it.
//
// The accepted keys, their types and their defaults are upstream's config spec
// (src/compiler/configSpecRaw.json); test/config.test.ts proves the schema matches it.
import { parse as parseJsonc, printParseErrorCode } from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { GratsConfigSpec } from "./configSpec.ts";
import { gratosHeader } from "../../effect/configHeader.ts";

/** A string, or an array of lines (upstream's `longString`). */
const LongString = Schema.Union([Schema.String, Schema.Array(Schema.String)]);

/** The `gratos` key as written: every option optional, no unknown option. */
export const GratsConfigInput = Schema.Struct({
  graphqlSchema: Schema.optionalKey(Schema.String),
  tsSchema: Schema.optionalKey(Schema.String),
  tsClientEnums: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nullableByDefault: Schema.optionalKey(Schema.Boolean),
  strictSemanticNullability: Schema.optionalKey(Schema.Boolean),
  reportTypeScriptTypeErrors: Schema.optionalKey(Schema.Boolean),
  schemaHeader: Schema.optionalKey(Schema.NullOr(LongString)),
  tsSchemaHeader: Schema.optionalKey(Schema.NullOr(LongString)),
  tsClientEnumsHeader: Schema.optionalKey(Schema.NullOr(LongString)),
  importModuleSpecifierEnding: Schema.optionalKey(Schema.String),
  EXPERIMENTAL__emitMetadata: Schema.optionalKey(Schema.Boolean),
  EXPERIMENTAL__emitResolverMap: Schema.optionalKey(Schema.Boolean),
  libraryImport: Schema.optionalKey(Schema.String),
});

/** The parsed config, after defaults: upstream's GratsConfig type. */
export const GratsConfigSchema = Schema.Struct({
  graphqlSchema: Schema.String,
  tsSchema: Schema.String,
  tsClientEnums: Schema.NullOr(Schema.String),
  nullableByDefault: Schema.Boolean,
  strictSemanticNullability: Schema.Boolean,
  reportTypeScriptTypeErrors: Schema.Boolean,
  schemaHeader: Schema.NullOr(Schema.String),
  tsSchemaHeader: Schema.NullOr(Schema.String),
  tsClientEnumsHeader: Schema.NullOr(Schema.String),
  importModuleSpecifierEnding: Schema.String,
  EXPERIMENTAL__emitMetadata: Schema.Boolean,
  EXPERIMENTAL__emitResolverMap: Schema.Boolean,
  libraryImport: Schema.String,
});

export type GratsConfig = typeof GratsConfigSchema.Type;

/** The tsconfig as far as Gratos reads it: only the `gratos` key. */
const Tsconfig = Schema.Struct({ gratos: Schema.optionalKey(Schema.Unknown) });

/** The problem a tsconfig with a `grats` key gets: the key Gratos read before 0.4.0. */
const RENAMED_KEY_PROBLEM =
  "its `grats` key is no longer read: rename it to `gratos` (Gratos 0.4.0 renamed the key)";

/** Upstream's defaults, decoded once: a spec key the schema lacks fails here. */
export const DEFAULT_GRATS_CONFIG: GratsConfig = Schema.decodeUnknownSync(GratsConfigSchema)(
  Object.fromEntries(
    Object.entries(GratsConfigSpec.properties).map(([key, property]) => [key, property.default]),
  ),
  { onExcessProperty: "error" },
);

/**
 * The defaults the Gratos CLI and generate() apply: upstream's, except the three headers name
 * Gratos and its `gratos` binary. DEFAULT_GRATS_CONFIG keeps upstream's headers, which the vendored
 * integration fixtures' committed files still carry.
 */
export const GRATOS_DEFAULT_HEADERS = {
  schemaHeader: gratosHeader(DEFAULT_GRATS_CONFIG.schemaHeader),
  tsSchemaHeader: gratosHeader(DEFAULT_GRATS_CONFIG.tsSchemaHeader),
  tsClientEnumsHeader: gratosHeader(DEFAULT_GRATS_CONFIG.tsClientEnumsHeader),
} as const;

const joinLines = (value: string | ReadonlyArray<string> | null): string | null =>
  value === null || typeof value === "string" ? value : value.join("\n");

export interface DecodedConfig {
  readonly config: GratsConfig;
  /** Upstream's warnings for experimental options, as Gratos words them. */
  readonly warnings: ReadonlyArray<string>;
}

/** Why a tsconfig's text cannot be read as Gratos config. */
export type ConfigProblem = string;

const describeParseErrors = (text: string, errors: ReadonlyArray<ParseError>): string =>
  errors
    .map((error) => {
      const before = text.slice(0, error.offset).split("\n");
      const line = before.length;
      const column = (before.at(-1)?.length ?? 0) + 1;
      return `${printParseErrorCode(error.error)} at ${line}:${column}`;
    })
    .join(", ");

/**
 * Parses a tsconfig's text (JSON with comments and trailing commas) and decodes its `gratos` key
 * into upstream's GratsConfig, with upstream's defaults (except the headers, which name Gratos:
 * GRATOS_DEFAULT_HEADERS) and `longString` joining.
 */
export const decodeGratsConfig = (text: string): Result.Result<DecodedConfig, ConfigProblem> => {
  const errors: Array<ParseError> = [];
  const raw: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    return Result.fail(`it is not valid JSON with comments (${describeParseErrors(text, errors)})`);
  }
  const tsconfig = Schema.decodeUnknownResult(Tsconfig)(raw);
  if (Result.isFailure(tsconfig)) {
    return Result.fail(`it must be a JSON object\n${tsconfig.failure.message}`);
  }
  // The tsconfig's own property, whatever its value (null included), alone or beside `gratos`.
  if (typeof raw === "object" && raw !== null && Object.hasOwn(raw, "grats")) {
    return Result.fail(RENAMED_KEY_PROBLEM);
  }
  const input = Schema.decodeUnknownResult(GratsConfigInput)(tsconfig.success.gratos ?? {}, {
    onExcessProperty: "error",
  });
  if (Result.isFailure(input)) {
    return Result.fail(`its \`gratos\` config is invalid\n${input.failure.message}`);
  }
  const given = input.success;
  const config: GratsConfig = {
    ...DEFAULT_GRATS_CONFIG,
    ...given,
    schemaHeader:
      given.schemaHeader === undefined
        ? GRATOS_DEFAULT_HEADERS.schemaHeader
        : joinLines(given.schemaHeader),
    tsSchemaHeader:
      given.tsSchemaHeader === undefined
        ? GRATOS_DEFAULT_HEADERS.tsSchemaHeader
        : joinLines(given.tsSchemaHeader),
    tsClientEnumsHeader:
      given.tsClientEnumsHeader === undefined
        ? GRATOS_DEFAULT_HEADERS.tsClientEnumsHeader
        : joinLines(given.tsClientEnumsHeader),
  };
  const warnings = Object.keys(given)
    .filter((key) => GratsConfigSpec.properties[key]?.experimental === true)
    .map(
      (key) =>
        `Gratos: The \`${key}\` option is experimental and will be renamed or removed in a future release.`,
    );
  return Result.succeed({ config, warnings });
};
