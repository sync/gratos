// Production build for apps/docs: compiles the playground compiler bundle, then overlaps its
// q=11 Brotli compression (which takes ~1.9 s on the ~5 MiB bundle) with `react-router build`
// before precompressing the remaining client assets.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build as viteBuild } from "vite";

import { compressAsset, precompressClient } from "./precompress.ts";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const compilerConfig = fileURLToPath(new URL("../compiler.vite.config.ts", import.meta.url));
const compilerFile = fileURLToPath(new URL("../app/compile/compiler.js", import.meta.url));
// React Router's CLI script itself, run with this Node: pnpm's node_modules/.bin shim is a shell
// script on Unix and a .cmd on Windows, so spawning it directly is not portable.
const reactRouterPackage = createRequire(import.meta.url).resolve("@react-router/dev/package.json");
const binOf = (manifest: unknown): string => {
  if (typeof manifest === "object" && manifest !== null && "bin" in manifest) {
    const { bin } = manifest;
    if (typeof bin === "object" && bin !== null && "react-router" in bin) {
      const path = bin["react-router"];
      if (typeof path === "string") {
        return path;
      }
    }
  }
  throw new Error(`${reactRouterPackage} has no react-router bin.`);
};
const reactRouterBin = join(
  dirname(reactRouterPackage),
  binOf(JSON.parse(readFileSync(reactRouterPackage, "utf8"))),
);
const clientDir = fileURLToPath(new URL("../build/client", import.meta.url));

const runReactRouterBuild = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [reactRouterBin, "build"], {
      cwd: appDir,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          signal !== null
            ? `react-router build terminated by signal ${signal}`
            : `react-router build exited with code ${String(code)}`,
        ),
      );
    });
  });

const main = async (): Promise<void> => {
  await viteBuild({ root: appDir, configFile: compilerConfig });

  const compilerSource = readFileSync(compilerFile);
  // Start compressing the ~5 MiB compiler bundle immediately in Node's libuv threadpool while
  // React Router builds the client and server bundles. Attach a no-op rejection handler so an
  // early failure in react-router build never turns into an unhandled rejection.
  const compilerBrotli = compressAsset(compilerSource);
  void compilerBrotli.catch(() => {});

  await runReactRouterBuild();
  await precompressClient(clientDir, {
    source: compilerSource,
    brotli: await compilerBrotli,
  });
};

await main();
