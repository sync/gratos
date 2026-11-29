import { defineConfig, mergeConfig } from "vitest/config";

import shared from "../../vitest.shared.ts";

// The tests serve the production build (build/, from `pnpm build`) in process, and the
// production-start test runs it as a process: one file at a time, so timings stay apart.
export default mergeConfig(
  shared,
  defineConfig({ test: { testTimeout: 30_000, fileParallelism: false } }),
);
