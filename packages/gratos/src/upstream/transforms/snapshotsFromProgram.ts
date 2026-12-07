import * as ts from "#typescript";
import { type ParsedCommandLineGrats } from "../gratsConfig.ts";
import {
  type ExtractionSnapshot,
  LIBRARY_IMPORT_NAME,
  extract,
} from "../Extractor.ts";
import {
  type DiagnosticsResult,
  type DiagnosticsWithoutLocationResult,
} from "../utils/DiagnosticError.ts";
import { collectResults } from "../utils/Result.ts";
import { err } from "../utils/Result.ts";
import { extend } from "../utils/helpers.ts";
import { wording } from "../../effect/wording.ts";

const TAG_REGEX = /@(gql)|(killsParentOnException)/i;

// TypeScript 7's SourceFileCache preserves the exact SourceFile object identity across snapshots
// when a file's contents and parse options are unchanged. Because `extract(sourceFile, config)`
// only inspects the file's AST/text plus the three key inputs below (and downstream transforms
// never mutate an ExtractionSnapshot), per-SourceFile extraction results can be reused across
// warm rebuilds.
const hasTagCache = new WeakMap<ts.SourceFile, boolean>();
const extractionCache = new WeakMap<
  ts.SourceFile,
  Map<string, DiagnosticsResult<ExtractionSnapshot>>
>();

function extractionKey(config: ParsedCommandLineGrats["raw"]["grats"]): string {
  return `${config.tsClientEnums != null ? "1" : "0"}\0${config.libraryImport ?? LIBRARY_IMPORT_NAME}\0${wording().name}`;
}

function hasGratsTag(sourceFile: ts.SourceFile): boolean {
  const cached = hasTagCache.get(sourceFile);
  if (cached !== undefined) {
    return cached;
  }
  const found = TAG_REGEX.test(sourceFile.text);
  hasTagCache.set(sourceFile, found);
  return found;
}

// Given a ts.Program, extract a set of ExtractionSnapshots from it.
// Unchanged SourceFile instances reuse their cached extraction result.
export function extractSnapshotsFromProgram(
  program: ts.Program,
  options: ParsedCommandLineGrats,
): DiagnosticsWithoutLocationResult<ExtractionSnapshot[]> {
  const errors: ts.DiagnosticWithLocation[] = [];
  const gratsSourceFiles = program.getSourceFiles().filter((sourceFile) => {
    // If the file doesn't contain any GraphQL definitions, skip it.
    if (!hasGratsTag(sourceFile)) {
      return false;
    }

    if (options.raw.grats.reportTypeScriptTypeErrors) {
      // If the user asked for us to report TypeScript errors, then we'll report them.
      const typeErrors = ts.getPreEmitDiagnostics(program, sourceFile);
      if (typeErrors.length > 0) {
        extend(errors, typeErrors);
        return false;
      }
    } else {
      // Otherwise, we will only report syntax errors, since they will prevent us from
      // extracting any GraphQL definitions.
      const syntaxErrors = program.getSyntacticDiagnostics(sourceFile);
      if (syntaxErrors.length > 0) {
        // It's not very helpful to report multiple syntax errors, so just report
        // the first one.
        errors.push(syntaxErrors[0]);
        return false;
      }
    }
    return true;
  });

  if (errors.length > 0) {
    return err(errors);
  }

  const key = extractionKey(options.raw.grats);
  const extractResults = gratsSourceFiles.map((sourceFile) => {
    let byKey = extractionCache.get(sourceFile);
    const cached = byKey?.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const result = extract(sourceFile, options.raw.grats);
    if (byKey === undefined) {
      byKey = new Map();
      extractionCache.set(sourceFile, byKey);
    }
    byKey.set(key, result);
    return result;
  });

  return collectResults(extractResults);
}
