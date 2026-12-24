import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vitest/config";

// The tests serve the production build (build/, from `pnpm build`) in process. They run as two
// groups (docs/plan.html "Faster everywhere", S2): every file in parallel, then the files that
// time something or start the host as a process (SERIAL), alone and one at a time, so timings
// stay apart. A test that renders an app component (test/changelog.test.tsx) imports its graphql
// tags, which babel-plugin-relay compiles, as in vite.config.ts. The projects set their own
// `include`: the repo's shared config would add its own to each (Vitest concatenates them).

/** The tests that time something or start the host as a process (on a fixed port). */
const SERIAL = [
  "test/playground.test.ts",
  "test/shutdown.test.ts",
  "test/benchSearch.test.ts",
  "test/production.test.ts",
  "test/search.test.ts",
];

export default defineConfig({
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
    passWithNoTests: false,
    testTimeout: 30_000,
    // One loads the whole compiler bundle, while the other packages' suites run.
    hookTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: "parallel",
          include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
          exclude: SERIAL,
          // Explicit, so this group stays first whatever the worker count.
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: "serial",
          include: SERIAL,
          fileParallelism: false,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
