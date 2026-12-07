// The compile playground's compiler (docs/plan.html "A compile playground", P1): one bundle,
// app/compile/compiler.js, built by this configuration alone (`pnpm run compiler`, which the
// package's dev and test scripts run first, and scripts/build.ts, which the build script runs),
// so the page, `pnpm dev` and the tests all run the same file. Its entry is the worker, app/compile/worker.ts, around gratos/compile.
//
// The engine runs on TypeScript 5.9.2 in a browser, so `#typescript` is the facade's 5.9.2
// pass-through (packages/gratos/src/ts/ts5.js), and the Node modules the engine imports are
// replaced: `path` and `node:path` by pathe (POSIX paths, which the in-memory compile uses),
// `url` by a module whose `fileURLToPath` is undefined (upstream's gratsRoot.ts checks for it).
// Nothing else is in this build, so the aliases need no scoping; the site's own configuration
// (vite.config.ts) has none.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import type { Plugin } from "vite";

/** packages/gratos/src, found through the gratos/compile entry. */
const gratosSrc = dirname(fileURLToPath(import.meta.resolve("gratos/compile")));

/** pathe, resolved from this package (the engine's own package does not depend on it). */
const pathe = fileURLToPath(import.meta.resolve("pathe"));

const URL_STUB = "\0compiler:url";

/** `url`, for upstream's gratsRoot.ts: no fileURLToPath in a browser. */
const urlStub: Plugin = {
  name: "compiler:url",
  enforce: "pre",
  resolveId: (source) => (source === "url" || source === "node:url" ? URL_STUB : undefined),
  load: (id) => (id === URL_STUB ? "export const fileURLToPath = undefined;\n" : undefined),
};

export default defineConfig({
  publicDir: false,
  logLevel: "warn",
  plugins: [urlStub],
  resolve: {
    alias: [
      { find: /^#typescript$/, replacement: join(gratosSrc, "ts", "ts5.js") },
      { find: /^(node:)?path$/, replacement: pathe },
    ],
  },
  build: {
    outDir: "app/compile",
    // The output directory holds the playground's sources too: never clear it.
    emptyOutDir: false,
    reportCompressedSize: false,
    target: "es2022",
    lib: {
      entry: "app/compile/worker.ts",
      formats: ["es"],
      fileName: () => "compiler.js",
    },
  },
});
