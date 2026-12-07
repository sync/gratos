// Fast path for decoding valid `gratos` configs directly from `GratsConfigSpec` without loading
// `effect/Schema`. On any parse error, invalid value, unknown key, `grats` key, non-standard
// prototype (such as `"__proto__"`), or anything unexpected, falls back by lazy-importing
// `./config.ts` (`decodeGratsConfig`) so error messages, error ordering, and Schema semantics are
// byte-for-byte identical.
import { parse as parseJsonc } from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { GratsConfigSpec } from "../upstream/configSpec.ts";
import type { GratsConfig } from "../upstream/gratsConfig.ts";
import type { ConfigProblem, DecodedConfig } from "./config.ts";
import { gratosHeader } from "./configHeader.ts";

type ConfigFieldValue = string | boolean | null;

const HEADER_KEYS = new Set(["schemaHeader", "tsSchemaHeader", "tsClientEnumsHeader"]);

const SPEC_ENTRIES = Object.entries(GratsConfigSpec.properties);
const SPEC_BY_KEY = new Map(SPEC_ENTRIES);

const DEFAULT_VALUES: ReadonlyMap<string, ConfigFieldValue> = new Map(
  SPEC_ENTRIES.map(([key, spec]): readonly [string, ConfigFieldValue] => {
    const rawDefault: unknown = spec.default;
    if (HEADER_KEYS.has(key) && (typeof rawDefault === "string" || rawDefault === null)) {
      return [key, gratosHeader(rawDefault)];
    }
    if (typeof rawDefault === "string" || typeof rawDefault === "boolean" || rawDefault === null) {
      return [key, rawDefault];
    }
    throw new Error(`Gratos: unexpected default value for \`${key}\``);
  }),
);

/** Plain JSON object with standard `Object.prototype` (rejects arrays and `"__proto__"` mutation). */
const isStandardPlainObject = (value: unknown): value is object =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

const decodePropertyValue = (
  value: unknown,
  spec: (typeof SPEC_ENTRIES)[number][1],
): { readonly decoded: ConfigFieldValue } | undefined => {
  if (value === null) {
    return spec.nullable ? { decoded: null } : undefined;
  }
  switch (spec.type.kind) {
    case "string":
      return typeof value === "string" ? { decoded: value } : undefined;
    case "boolean":
      return typeof value === "boolean" ? { decoded: value } : undefined;
    case "longString": {
      if (typeof value === "string") {
        return { decoded: value };
      }
      if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
        return { decoded: value.join("\n") };
      }
      return undefined;
    }
    default:
      return undefined;
  }
};

const readString = (
  values: ReadonlyMap<string, ConfigFieldValue>,
  key: string,
): string | undefined => {
  const value = values.get(key);
  return typeof value === "string" ? value : undefined;
};

const readNullableString = (
  values: ReadonlyMap<string, ConfigFieldValue>,
  key: string,
): { readonly value: string | null } | undefined => {
  const value = values.get(key);
  return typeof value === "string" || value === null ? { value } : undefined;
};

const readBoolean = (
  values: ReadonlyMap<string, ConfigFieldValue>,
  key: string,
): boolean | undefined => {
  const value = values.get(key);
  return typeof value === "boolean" ? value : undefined;
};

const assembleConfig = (values: ReadonlyMap<string, ConfigFieldValue>): GratsConfig | undefined => {
  const graphqlSchema = readString(values, "graphqlSchema");
  const tsSchema = readString(values, "tsSchema");
  const tsClientEnums = readNullableString(values, "tsClientEnums");
  const nullableByDefault = readBoolean(values, "nullableByDefault");
  const strictSemanticNullability = readBoolean(values, "strictSemanticNullability");
  const reportTypeScriptTypeErrors = readBoolean(values, "reportTypeScriptTypeErrors");
  const schemaHeader = readNullableString(values, "schemaHeader");
  const tsSchemaHeader = readNullableString(values, "tsSchemaHeader");
  const tsClientEnumsHeader = readNullableString(values, "tsClientEnumsHeader");
  const importModuleSpecifierEnding = readString(values, "importModuleSpecifierEnding");
  const emitMetadata = readBoolean(values, "EXPERIMENTAL__emitMetadata");
  const emitResolverMap = readBoolean(values, "EXPERIMENTAL__emitResolverMap");
  const libraryImport = readString(values, "libraryImport");
  if (
    values.size !== 13 ||
    graphqlSchema === undefined ||
    tsSchema === undefined ||
    tsClientEnums === undefined ||
    nullableByDefault === undefined ||
    strictSemanticNullability === undefined ||
    reportTypeScriptTypeErrors === undefined ||
    schemaHeader === undefined ||
    tsSchemaHeader === undefined ||
    tsClientEnumsHeader === undefined ||
    importModuleSpecifierEnding === undefined ||
    emitMetadata === undefined ||
    emitResolverMap === undefined ||
    libraryImport === undefined
  ) {
    return undefined;
  }
  return {
    graphqlSchema,
    tsSchema,
    tsClientEnums: tsClientEnums.value,
    nullableByDefault,
    strictSemanticNullability,
    reportTypeScriptTypeErrors,
    schemaHeader: schemaHeader.value,
    tsSchemaHeader: tsSchemaHeader.value,
    tsClientEnumsHeader: tsClientEnumsHeader.value,
    importModuleSpecifierEnding,
    EXPERIMENTAL__emitMetadata: emitMetadata,
    EXPERIMENTAL__emitResolverMap: emitResolverMap,
    libraryImport,
  };
};

/**
 * Decodes valid `gratos` configs using `GratsConfigSpec.properties` directly. Returns `undefined`
 * on any parse error or invalid/unexpected input so the caller delegates to Schema (`./config.ts`).
 */
export const tryDecodeGratsConfigFast = (text: string): DecodedConfig | undefined => {
  const errors: Array<ParseError> = [];
  const raw: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0 || !isStandardPlainObject(raw)) {
    return undefined;
  }
  if (Object.hasOwn(raw, "grats")) {
    return undefined;
  }
  const gratosDescriptor = Object.getOwnPropertyDescriptor(raw, "gratos");
  const rawGratos: unknown = gratosDescriptor?.value;
  if (rawGratos !== undefined && rawGratos !== null && !isStandardPlainObject(rawGratos)) {
    return undefined;
  }

  const values = new Map(DEFAULT_VALUES);
  if (rawGratos !== undefined && rawGratos !== null) {
    for (const [key, value] of Object.entries(rawGratos)) {
      const spec = SPEC_BY_KEY.get(key);
      if (spec === undefined) {
        return undefined;
      }
      const matched = decodePropertyValue(value, spec);
      if (matched === undefined) {
        return undefined;
      }
      values.set(key, matched.decoded);
    }
  }

  const config = assembleConfig(values);
  if (config === undefined) {
    return undefined;
  }

  // Emit experimental warnings in schema property order, matching Schema.Struct decoding.
  const warnings: Array<string> = [];
  if (rawGratos !== undefined && rawGratos !== null) {
    for (const [key, spec] of SPEC_ENTRIES) {
      if (spec.experimental === true && Object.hasOwn(rawGratos, key)) {
        warnings.push(
          `Gratos: The \`${key}\` option is experimental and will be renamed or removed in a future release.`,
        );
      }
    }
  }

  return { config, warnings };
};

/**
 * Decodes a tsconfig's `gratos` key via the spec-driven fast path for valid configs, falling back
 * to `./config.ts` (`decodeGratsConfig`) on any failure so diagnostics are Schema-identical.
 */
export const decodeGratsConfigFast = (
  text: string,
): Effect.Effect<Result.Result<DecodedConfig, ConfigProblem>> => {
  const fast = tryDecodeGratsConfigFast(text);
  if (fast !== undefined) {
    return Effect.succeed(Result.succeed(fast));
  }
  return Effect.promise(() => import("./config.ts")).pipe(
    Effect.map((mod) => mod.decodeGratsConfig(text)),
  );
};
