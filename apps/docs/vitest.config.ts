import babel from "@rolldown/plugin-babel";
import { defineConfig, mergeConfig } from "vitest/config";

import shared from "../../vitest.shared.ts";

// The tests serve the production build (build/, from `pnpm build`) in process, and the
// production-start test runs it as a process: one file at a time, so timings stay apart. A test
// that renders an app component (test/changelog.test.tsx) imports its graphql tags, which
// babel-plugin-relay compiles, as in vite.config.ts.
export default mergeConfig(
  shared,
  defineConfig({
    plugins: [
      babel({
        include: /[/\\]app[/\\].+\.tsx?(?:$|\?)/,
        plugins: [
          [
            "babel-plugin-relay",
            {
              artifactDirectory: new URL("src/generated/relay", import.meta.url).pathname,
              eagerEsModules: true,
            },
          ],
        ],
      }),
    ],
    test: {
      include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
      testTimeout: 30_000,
      fileParallelism: false,
    },
  }),
);
