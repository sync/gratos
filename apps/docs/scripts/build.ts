// Production build for apps/docs: compiles the playground compiler bundle, then overlaps its
// q=11 Brotli compression (which takes ~1.9 s on the ~5 MiB bundle) with `react-router build`
// before precompressing the remaining client assets.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { build as viteBuild } from "vite";

import { compressAsset, precompressClient } from "./precompress.ts";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const compilerConfig = fileURLToPath(new URL("../compiler.vite.config.ts", import.meta.url));
const compilerFile = fileURLToPath(new URL("../app/compile/compiler.js", import.meta.url));
const reactRouterBin = fileURLToPath(new URL("../node_modules/.bin/react-router", import.meta.url));
const clientDir = fileURLToPath(new URL("../build/client", import.meta.url));

const runReactRouterBuild = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(reactRouterBin, ["build"], { cwd: appDir, stdio: "inherit" });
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
  await viteBuild({ configFile: compilerConfig });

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
