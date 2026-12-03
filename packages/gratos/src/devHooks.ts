// The module hooks `gratos dev` gives the app it runs (`node --import <this file>`), never a
// production start (docs/plan.html "Faster everywhere", S8). They make each reload a new copy of
// the app's own modules, and tell the supervisor which files a reload cannot reach.
//
// serveDev imports the app's entry at `?gratos-dev=N`. From there, a file this hook versions gets
// its importer's N:
// - an ESM file under the reload root (the tsconfig's folder, as a real path), with one of the
//   extensions the program accepts, imported by a module of generation N;
// - never a file under node_modules, so effect, graphql and the rest stay loaded once;
// - never a file already loaded without a version (the boot files: src/server.ts, src/tracing.ts),
//   which keeps that one copy in every generation, so a Context tag or class defined there has one
//   identity.
// Every other file loads once, without a version. The hook sends each such file (outside
// node_modules) to the supervisor as it loads, so an edit to one restarts the app.
//
// This module imports only Node's built-ins and src/devProtocol.ts: it runs before the app.
import { registerHooks } from "node:module";
import { extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { EXTENSIONS_ENV, GENERATION_PARAM, ROOT_ENV } from "./devProtocol.ts";
import type { AppMessage } from "./devProtocol.ts";

const root = process.env[ROOT_ENV];
const extensions = new Set((process.env[EXTENSIONS_ENV] ?? ".ts,.tsx,.mts").split(","));
const NODE_MODULES = `${sep}node_modules${sep}`;

/** Files loaded without a version, as real paths. */
const unversioned = new Set<string>();
let pending: Array<string> = [];

const report = (path: string): void => {
  if (pending.length === 0) {
    queueMicrotask(() => {
      const files = pending;
      pending = [];
      const message: AppMessage = { type: "gratos-dev:loaded", files };
      process.send?.(message);
    });
  }
  pending.push(path);
};

const generationOf = (url: string | undefined): string | null => {
  if (url === undefined || !url.startsWith("file:")) {
    return null;
  }
  return new URL(url).searchParams.get(GENERATION_PARAM);
};

/** CommonJS has one cache, by file name: a query does not make a new copy, so never version it. */
const isCommonJs = (format: string | null | undefined): boolean =>
  format === "commonjs" || format === "commonjs-typescript";

/** Reports a file that loads once, without a version: an edit to it restarts the app. */
const loadedOnce = (path: string): void => {
  if (!path.includes(NODE_MODULES) && !unversioned.has(path)) {
    unversioned.add(path);
    report(path);
  }
};

const versionable = (path: string): boolean =>
  root !== undefined &&
  path.startsWith(`${root}${sep}`) &&
  !path.includes(NODE_MODULES) &&
  extensions.has(extname(path)) &&
  !unversioned.has(path);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    if (!result.url.startsWith("file:")) {
      return result;
    }
    const url = new URL(result.url);
    const generation = url.searchParams.get(GENERATION_PARAM) ?? generationOf(context.parentURL);
    url.searchParams.delete(GENERATION_PARAM);
    // The path alone: fileURLToPath ignores the rest of the query.
    const path = fileURLToPath(url);
    if (generation !== null && !isCommonJs(result.format) && versionable(path)) {
      url.searchParams.set(GENERATION_PARAM, generation);
      return { ...result, url: url.href };
    }
    loadedOnce(path);
    // A file that cannot be versioned loads once, whatever its importer's generation.
    return { ...result, url: url.href };
  },
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    // A file whose format only loading tells (a `.js` or `.ts` in a package with no `type`) and
    // turns out CommonJS: Node keeps one copy of it, so an edit to it restarts the app.
    if (url.startsWith("file:") && isCommonJs(result.format)) {
      loadedOnce(fileURLToPath(url));
    }
    return result;
  },
});
