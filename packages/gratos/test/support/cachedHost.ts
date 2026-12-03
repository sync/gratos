// A TypeScript 5 compiler host that parses each file that cannot change during a test run only
// once (docs/plan.html "Faster everywhere", S1): TypeScript's lib files, the declaration files
// under node_modules, and the vendored Types.ts. Every fixture program loads the same few hundred
// of them; a fresh host parses them all again each time. Fixture files and scratch files are
// never cached: they are read as a fresh host reads them.
//
// TypeScript reuses a SourceFile across programs (its language service does), as long as it was
// parsed with the same language version and parent nodes set. On the TypeScript 7 facade, a
// host carries only its options (tsgo reads the files), so it is returned as it is.
import { sep } from "node:path";

import type { CompilerHost, SourceFile } from "#typescript";

/** Whether `fileName` is one that cannot change while the tests run. */
const isImmutable = (fileName: string, immutableFiles: ReadonlySet<string>): boolean =>
  fileName.split(sep).includes("node_modules") ||
  fileName.split("/").includes("node_modules") ||
  immutableFiles.has(fileName);

/**
 * A cache for one TypeScript instance: the function it returns gives a host its getSourceFile
 * served from the cache for immutable files. `immutableFiles` are other files to cache, by path.
 */
export const sourceFileCache = (immutableFiles: ReadonlyArray<string> = []) => {
  const immutable = new Set(immutableFiles);
  const cache = new Map<string, SourceFile | undefined>();
  return (host: CompilerHost): CompilerHost => {
    // The TypeScript 7 facade's host: typed as TypeScript 5's, but it has no getSourceFile.
    if (!Object.hasOwn(host, "getSourceFile")) {
      return host;
    }
    const getSourceFile: CompilerHost["getSourceFile"] = (fileName, languageVersion, ...rest) => {
      if (!isImmutable(fileName, immutable)) {
        return host.getSourceFile(fileName, languageVersion, ...rest);
      }
      const key = `${JSON.stringify(languageVersion)}\0${fileName}`;
      if (!cache.has(key)) {
        cache.set(key, host.getSourceFile(fileName, languageVersion, ...rest));
      }
      return cache.get(key);
    };
    // A new host (TypeScript's is a plain object), so the original is still the one called.
    return { ...host, getSourceFile };
  };
};
