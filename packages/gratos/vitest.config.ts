// The package's tests, as two Vitest projects that `vitest run` runs at the same time
// (docs/plan.html "Faster everywhere", S1): every test on the TypeScript 7 facade, and the
// fixture suites again on TypeScript 5.9.2 (vitest.parity.config.ts, parity bar (b)). With
// GRATOS_UPDATE_FIXTURES=1, which rewrites the snapshots, they run one after the other.
import { defineConfig, mergeConfig } from "vitest/config";

import shared from "../../vitest.shared.ts";

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      testTimeout: 60_000,
      projects: [
        {
          extends: true,
          test: {
            name: "ts7",
            // TypeScript 7 first when updating, then 5.9.2 (vitest.parity.config.ts).
            sequence: { groupOrder: process.env["GRATOS_UPDATE_FIXTURES"] === "1" ? 1 : 0 },
          },
        },
        "./vitest.parity.config.ts",
      ],
    },
  }),
);
