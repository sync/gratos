// The release workflow's guarantees and gate coverage (.github/workflows/release.yml,
// docs/plan.html F7, AGENTS.md "Releasing"):
//
// - no Actions cache, no pnpm cache and no Turbo remote cache in any job, and `package-manager-cache`
//   off by name on every setup-node step;
// - one release run at a time, never cancelled;
// - immutable artifact handoff by id with digest-mismatch: error and verify-pack --plan-sha256 in
//   every install-test leg and in publish, before install-test and publish run;
// - minimal permissions per job (only publish holds id-token: write, and runs a root-only
//   `--ignore-scripts` install);
// - every `test` matrix leg is a `turbo run` command whose `--dry=json` graph, combined across legs
//   with no duplicates, equals `turbo run check --dry=json`, with only the allowlisted order-only
//   dependency edges skipped by `--only`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = new URL("../../../", import.meta.url);
const rootDir = fileURLToPath(root);
const read = (path: string): string => readFileSync(new URL(path, root), "utf8");

type Data =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Data>
  | { readonly [key: string]: Data };

type DataObject = { readonly [key: string]: Data };

const toData = (value: unknown): Data => {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => toData(entry));
  }
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, toData(inner)]));
  }
  return null;
};

const isObject = (value: Data | undefined): value is DataObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isList = (value: Data | undefined): value is ReadonlyArray<Data> => Array.isArray(value);

const asObject = (value: Data | undefined): DataObject => (isObject(value) ? value : {});

const asList = (value: Data | undefined): ReadonlyArray<Data> => (isList(value) ? value : []);

const asString = (value: Data | undefined): string => (typeof value === "string" ? value : "");

const asStringList = (value: Data | undefined): ReadonlyArray<string> =>
  asList(value).flatMap((entry) => (typeof entry === "string" ? [entry] : []));

interface DryRunTask {
  readonly taskId: string;
  readonly command: string;
  readonly dependencies: ReadonlyArray<string>;
  readonly cliArguments: ReadonlyArray<string>;
}

interface DryRun {
  readonly envMode: string;
  readonly executable: ReadonlyMap<string, DryRunTask>;
  /** Tasks that run no command (such as `transit`), with their dependencies. */
  readonly scheduling: ReadonlyMap<string, DryRunTask>;
}

// Turbo's own CLI script, run with this Node (not pnpm exec, which may touch node_modules).
const turboPackage = createRequire(import.meta.url).resolve("turbo/package.json");
const turboBin = join(dirname(turboPackage), "bin", "turbo");

/**
 * The environment for the nested dry runs: none of the caller's TURBO_* settings (a remote-cache
 * token in ci.yml on main, or an env-mode override, would otherwise make the graph depend on the
 * caller, or make Turbo reach the network), and no telemetry or update check.
 */
const dryRunEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("TURBO_")) {
      env[key] = value;
    }
  }
  return {
    ...env,
    TURBO_TELEMETRY_DISABLED: "1",
    TURBO_NO_UPDATE_NOTIFIER: "1",
    DO_NOT_TRACK: "1",
  };
};

/**
 * Runs `turbo run --dry=json --cache=local:,remote: <args>` from the repo root (no cache read or
 * written, offline, at most 20 s) and returns its tasks. The flags come before the leg's own
 * arguments, which never contain `--`, so they always reach Turbo, never a task.
 */
const turboDryRun = (turboArgs: ReadonlyArray<string>): DryRun => {
  const stdout = execFileSync(
    process.execPath,
    [turboBin, "run", "--dry=json", "--cache=local:,remote:", ...turboArgs],
    {
      cwd: rootDir,
      encoding: "utf8",
      env: dryRunEnv(),
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 20_000,
    },
  );
  const parsed = asObject(toData(JSON.parse(stdout)));
  const executable = new Map<string, DryRunTask>();
  const scheduling = new Map<string, DryRunTask>();
  for (const rawTask of asList(parsed["tasks"])) {
    const task = asObject(rawTask);
    const command = asString(task["command"]);
    const taskId = asString(task["taskId"]);
    const entry = {
      taskId,
      command,
      dependencies: asStringList(task["dependencies"]),
      cliArguments: asStringList(task["cliArguments"]),
    };
    (command === "<NONEXISTENT>" ? scheduling : executable).set(taskId, entry);
  }
  return { envMode: asString(parsed["envMode"]), executable, scheduling };
};

/**
 * Dependency edges in `turbo run check` that exist only for single-machine CPU isolation (plan S1,
 * PR #9) and may be skipped with `--only` when the dependent runs on its own runner. Any other
 * skipped edge (such as `docs#test -> docs#build`) fails the coverage test.
 */
const ALLOWED_SKIPPED_EDGES = new Set([
  "orders-example#test -> gratos#test",
  "orders-example#test -> gratos-server#test",
]);

const releaseText = read(".github/workflows/release.yml");
const releaseWorkflow = asObject(toData(parse(releaseText)));
const jobs = asObject(releaseWorkflow["jobs"]);

const jobSteps = (jobName: string): ReadonlyArray<DataObject> =>
  asList(asObject(jobs[jobName])["steps"]).map(asObject);

describe("release.yml", () => {
  it("keeps concurrency non-cancelling and disables all caches across every job", () => {
    expect(releaseWorkflow["permissions"]).toEqual({});
    expect(releaseWorkflow["concurrency"]).toBe("${{ github.workflow }}-${{ github.ref }}");
    expect(releaseText).not.toMatch(/cancel-in-progress:\s*true/);
    expect(releaseText).not.toContain("actions/cache");
    expect(releaseText).not.toContain("TURBO_TOKEN");
    expect(releaseText).not.toContain("TURBO_TEAM");

    let setupNodeCount = 0;
    for (const [jobName, rawJob] of Object.entries(jobs)) {
      const job = asObject(rawJob);
      expect(job["environment"], `${jobName} has no environment`).toBeUndefined();
      for (const step of jobSteps(jobName)) {
        const uses = asString(step["uses"]);
        const withArgs = asObject(step["with"]);
        if (uses.startsWith("actions/setup-node@")) {
          setupNodeCount += 1;
          expect(withArgs["cache"], `${jobName} setup-node has no cache`).toBeUndefined();
          expect(
            withArgs["package-manager-cache"],
            `${jobName} setup-node disables package-manager-cache`,
          ).toBe(false);
        }
        if (uses.startsWith("actions/checkout@")) {
          expect(
            withArgs["persist-credentials"],
            `${jobName} checkout disables persist-credentials`,
          ).toBe(false);
        }
      }
    }
    expect(setupNodeCount).toBe(Object.keys(jobs).length);
  });

  it("preserves permissions, artifact handoff and execution steps in release, install-test and publish", () => {
    const releaseJob = asObject(jobs["release"]);
    expect(releaseJob["permissions"]).toEqual({ contents: "write", "pull-requests": "write" });
    expect(releaseJob["outputs"]).toEqual({
      "pack-artifact-id": "${{ steps.upload.outputs.artifact-id }}",
      "plan-sha256": "${{ steps.packed.outputs.plan-sha256 }}",
    });

    const installTestJob = asObject(jobs["install-test"]);
    expect(installTestJob["needs"]).toBe("release");
    expect(installTestJob["if"]).toBe("needs.release.outputs.pack-artifact-id != ''");
    expect(installTestJob["permissions"]).toEqual({ contents: "read" });
    expect(asObject(asObject(installTestJob["strategy"])["matrix"])["peers"]).toEqual([
      "min",
      "newest",
      "core",
    ]);
    const installSteps = jobSteps("install-test");
    expect(installSteps.some((step) => asString(step["uses"]).startsWith("pnpm/"))).toBe(false);
    expect(installSteps.some((step) => asString(step["run"]).includes("pnpm install"))).toBe(false);

    const publishJob = asObject(jobs["publish"]);
    expect(publishJob["needs"]).toEqual(["release", "test", "install-test"]);
    expect(publishJob["if"]).toBe("needs.release.outputs.pack-artifact-id != ''");
    expect(publishJob["permissions"]).toEqual({ contents: "write", "id-token": "write" });

    for (const jobName of ["install-test", "publish"]) {
      const steps = jobSteps(jobName);
      const downloadIndex = steps.findIndex((step) =>
        asString(step["uses"]).startsWith("actions/download-artifact@"),
      );
      expect(downloadIndex, `${jobName} downloads the pack artifact`).toBeGreaterThan(-1);
      expect(asObject(steps[downloadIndex]?.["with"])).toEqual({
        "artifact-ids": "${{ needs.release.outputs.pack-artifact-id }}",
        path: ".pack",
        "merge-multiple": true,
        "digest-mismatch": "error",
      });
      const verifyIndex = steps.findIndex((step) =>
        asString(step["run"]).includes(
          'node scripts/verify-pack.ts .pack --plan-sha256 "$PLAN_SHA256"',
        ),
      );
      expect(verifyIndex, `${jobName} runs verify-pack after download`).toBeGreaterThan(
        downloadIndex,
      );
      expect(asObject(steps[verifyIndex]?.["env"])["PLAN_SHA256"]).toBe(
        "${{ needs.release.outputs.plan-sha256 }}",
      );
      if (jobName === "install-test") {
        const runIndex = steps.findIndex(
          (step) =>
            asString(step["run"]) ===
            'node scripts/install-test.ts .pack --peers "${{ matrix.peers }}"',
        );
        expect(runIndex, "install-test runs install-test.ts after verify-pack").toBeGreaterThan(
          verifyIndex,
        );
      }
    }

    const publishSteps = jobSteps("publish");
    const publishInstall = publishSteps.find((step) =>
      asString(step["run"]).startsWith("pnpm install "),
    );
    expect(asString(publishInstall?.["run"])).toBe(
      "pnpm install --frozen-lockfile --ignore-scripts --filter .",
    );
  });

  it("shards the test gate across turbo legs matching `turbo run check --dry=json`", () => {
    const testJob = asObject(jobs["test"]);
    expect(testJob["needs"]).toBe("release");
    expect(testJob["if"]).toBe("needs.release.outputs.pack-artifact-id != ''");
    expect(testJob["permissions"]).toEqual({ contents: "read" });

    const testSteps = jobSteps("test");
    const installIndex = testSteps.findIndex(
      (step) => asString(step["run"]) === "pnpm install --frozen-lockfile",
    );
    const gateIndex = testSteps.findIndex(
      (step) => asString(step["run"]) === "${{ matrix.command }}",
    );
    expect(installIndex, "test installs dependencies with --frozen-lockfile").toBeGreaterThan(-1);
    expect(gateIndex, "test executes ${{ matrix.command }} after install").toBeGreaterThan(
      installIndex,
    );

    const matrix = asObject(asObject(testJob["strategy"])["matrix"]);
    const legs = asList(matrix["include"]).map(asObject);
    expect(legs.length).toBeGreaterThan(1);

    const checkGraph = turboDryRun(["check"]);
    const covered: Array<string> = [];
    const skippedEdges = new Set<string>();

    for (const leg of legs) {
      const name = asString(leg["name"]);
      const command = asString(leg["command"]).trim().replaceAll(/\s+/g, " ");
      expect(
        command.startsWith("pnpm exec turbo run "),
        `leg ${name} runs through turbo so strict env mode and package scripts apply`,
      ).toBe(true);

      const turboArgs = command.slice("pnpm exec turbo run ".length).split(" ");
      expect(turboArgs, `leg ${name} passes no arguments through to its tasks`).not.toContain("--");
      const legGraph = turboDryRun(turboArgs);
      expect(legGraph.envMode, `leg ${name} uses strict env mode`).toBe("strict");

      for (const [taskId, legTask] of legGraph.executable) {
        covered.push(taskId);
        const checkTask = checkGraph.executable.get(taskId);
        if (checkTask === undefined) {
          continue;
        }
        expect(legTask.cliArguments, `leg ${name} runs ${taskId} as check does`).toEqual(
          checkTask.cliArguments,
        );
        const legDeps = new Set(legTask.dependencies);
        for (const dep of checkTask.dependencies) {
          if (checkGraph.executable.has(dep) && !legDeps.has(dep)) {
            skippedEdges.add(`${taskId} -> ${dep}`);
          }
        }
      }
    }

    // A task that runs no command only schedules (`transit`): none, other than the `check`
    // aggregates themselves, may depend on one that runs, or a dependency through it would escape
    // the skipped-edge check below.
    for (const [taskId, task] of checkGraph.scheduling) {
      if (taskId.endsWith("#check")) {
        continue;
      }
      const runningDeps = task.dependencies.filter((dep) => checkGraph.executable.has(dep));
      expect(runningDeps, `${taskId} schedules only`).toEqual([]);
    }

    // Union of legs matches `pnpm check` exactly, with no duplicates.
    expect(new Set(covered).size).toBe(covered.length);
    expect([...new Set(covered)].toSorted()).toEqual([...checkGraph.executable.keys()].toSorted());

    // Only the allowlisted order-only CPU-isolation edges may be skipped via `--only`.
    expect([...skippedEdges].toSorted()).toEqual([...ALLOWED_SKIPPED_EDGES].toSorted());
  });
});
