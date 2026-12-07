// The release workflow's guarantees and gate coverage (.github/workflows/release.yml,
// docs/plan.html F7, AGENTS.md "Releasing"):
//
// - no Actions cache, no pnpm cache and no Turbo remote cache in any job, and `package-manager-cache`
//   off by name on every setup-node step;
// - one release run at a time, never cancelled;
// - immutable artifact handoff by id with digest-mismatch: error and verify-pack --plan-sha256 in
//   every install-test leg and in publish;
// - minimal permissions per job (only publish holds id-token: write, and runs --ignore-scripts);
// - the sharded `test` matrix executes the exact set of tasks of `pnpm check` (`turbo run check`),
//   including both TypeScript parity projects of `gratos#test`, so a new package or check task
//   never slips past the release gate.
import { existsSync, readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = new URL("../../../", import.meta.url);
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

const asObject = (value: Data | undefined): DataObject => (isObject(value) ? value : {});

const isList = (value: Data | undefined): value is ReadonlyArray<Data> => Array.isArray(value);

const asList = (value: Data | undefined): ReadonlyArray<Data> => (isList(value) ? value : []);

const asString = (value: Data | undefined): string => (typeof value === "string" ? value : "");

const asStringList = (value: Data | undefined): ReadonlyArray<string> =>
  asList(value).flatMap((entry) => (typeof entry === "string" ? [entry] : []));

const parseJson = (text: string): DataObject => asObject(toData(JSON.parse(text)));

const releaseText = read(".github/workflows/release.yml");
const releaseWorkflow = asObject(toData(parse(releaseText)));
const jobs = asObject(releaseWorkflow["jobs"]);

const jobSteps = (jobName: string): ReadonlyArray<DataObject> =>
  asList(asObject(jobs[jobName])["steps"]).map(asObject);

/** Every workspace package directory declared in pnpm-workspace.yaml, with its manifest and turbo.json. */
interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly scripts: DataObject;
  readonly turboTasks: DataObject;
}

const workspacePackages = (): ReadonlyArray<WorkspacePackage> => {
  const workspace = asObject(toData(parse(read("pnpm-workspace.yaml"))));
  const patterns = asStringList(workspace["packages"]);
  const packages: Array<WorkspacePackage> = [];
  for (const pattern of patterns) {
    if (!pattern.endsWith("/*")) {
      throw new Error(`Unsupported workspace pattern in pnpm-workspace.yaml: ${pattern}`);
    }
    const parent = pattern.slice(0, -2);
    for (const entry of readdirSync(new URL(parent, root), { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const dir = `${parent}/${entry.name}`;
      const manifestPath = `${dir}/package.json`;
      if (!existsSync(new URL(manifestPath, root))) {
        continue;
      }
      const manifest = parseJson(read(manifestPath));
      const name = asString(manifest["name"]);
      const turboPath = `${dir}/turbo.json`;
      const turboTasks = existsSync(new URL(turboPath, root))
        ? asObject(parseJson(read(turboPath))["tasks"])
        : {};
      packages.push({
        name,
        dir,
        scripts: asObject(manifest["scripts"]),
        turboTasks,
      });
    }
  }
  return packages;
};

/** The exact set of executable task IDs that `turbo run check` executes across the workspace. */
const expectedCheckTasks = (): ReadonlySet<string> => {
  const rootTurbo = asObject(parseJson(read("turbo.json"))["tasks"]);
  const rootScripts = asObject(parseJson(read("package.json"))["scripts"]);
  const checkDeps = asStringList(asObject(rootTurbo["check"])["dependsOn"]);
  const packages = workspacePackages();
  const tasks = new Set<string>();

  const addPackageTask = (pkg: WorkspacePackage, task: string): void => {
    if (typeof pkg.scripts[task] !== "string") {
      return;
    }
    const id = `${pkg.name}#${task}`;
    if (tasks.has(id)) {
      return;
    }
    tasks.add(id);
    // Include same-package `dependsOn` tasks from both root and package turbo.json (e.g. docs#build).
    const depLists = [
      ...asStringList(asObject(rootTurbo[task])["dependsOn"]),
      ...asStringList(asObject(pkg.turboTasks[task])["dependsOn"]),
    ];
    for (const dep of depLists) {
      if (dep === "$TURBO_EXTENDS$" || dep.startsWith("^") || dep.includes("#")) {
        continue;
      }
      addPackageTask(pkg, dep);
    }
  };

  for (const dep of checkDeps) {
    if (dep.startsWith("//#")) {
      const rootTask = dep.slice(3);
      if (typeof rootScripts[rootTask] === "string") {
        tasks.add(dep);
      }
      continue;
    }
    for (const pkg of packages) {
      addPackageTask(pkg, dep);
    }
  }
  return tasks;
};

/** Expands a single `test` matrix leg's command into the turbo task IDs it runs. */
const coveredTasksForCommand = (
  command: string,
  packages: ReadonlyArray<WorkspacePackage>,
  rootTurbo: DataObject,
): ReadonlyArray<string> => {
  const normalized = command.trim().replaceAll(/\s+/g, " ");
  if (normalized.startsWith("pnpm exec turbo run ")) {
    const tokens = normalized.slice("pnpm exec turbo run ".length).split(" ");
    const filter = tokens.find((token) => token.startsWith("--filter="))?.slice("--filter=".length);
    const taskTokens = tokens.filter((token) => !token.startsWith("--"));
    const scope = filter === undefined ? packages : packages.filter((pkg) => pkg.name === filter);
    const covered: Array<string> = [];

    const addPkgTask = (pkg: WorkspacePackage, task: string): void => {
      if (typeof pkg.scripts[task] !== "string") {
        return;
      }
      const id = `${pkg.name}#${task}`;
      if (!covered.includes(id)) {
        covered.push(id);
      }
      const deps = [
        ...asStringList(asObject(rootTurbo[task])["dependsOn"]),
        ...asStringList(asObject(pkg.turboTasks[task])["dependsOn"]),
      ];
      for (const dep of deps) {
        if (dep === "$TURBO_EXTENDS$" || dep.startsWith("^") || dep.includes("#")) {
          continue;
        }
        addPkgTask(pkg, dep);
      }
    };

    for (const token of taskTokens) {
      if (token.startsWith("//#")) {
        covered.push(token);
      } else if (token.includes("#")) {
        const [pkgName, task] = token.split("#");
        const pkg = scope.find((candidate) => candidate.name === pkgName);
        if (pkg !== undefined && task !== undefined) {
          addPkgTask(pkg, task);
        }
      } else {
        for (const pkg of scope) {
          addPkgTask(pkg, token);
        }
      }
    }
    return covered;
  }

  const filterTest = /^pnpm --filter (\S+) test$/.exec(normalized);
  if (filterTest?.[1] !== undefined) {
    return [`${filterTest[1]}#test`];
  }

  const gratosProject = /^pnpm --filter gratos exec vitest run --project (\S+)$/.exec(normalized);
  if (gratosProject?.[1] !== undefined) {
    return [`gratos#test:${gratosProject[1]}`];
  }

  throw new Error(`Unrecognized release test leg command: ${normalized}`);
};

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

  it("preserves release, install-test and publish permissions and artifact handoff", () => {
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
      const download = steps.find((step) =>
        asString(step["uses"]).startsWith("actions/download-artifact@"),
      );
      expect(download, `${jobName} downloads the pack artifact`).toBeDefined();
      expect(asObject(download?.["with"])).toEqual({
        "artifact-ids": "${{ needs.release.outputs.pack-artifact-id }}",
        path: ".pack",
        "merge-multiple": true,
        "digest-mismatch": "error",
      });
      const verify = steps.find((step) =>
        asString(step["run"]).includes(
          'node scripts/verify-pack.ts .pack --plan-sha256 "$PLAN_SHA256"',
        ),
      );
      expect(verify, `${jobName} runs verify-pack`).toBeDefined();
      expect(asObject(verify?.["env"])["PLAN_SHA256"]).toBe(
        "${{ needs.release.outputs.plan-sha256 }}",
      );
    }

    const publishSteps = jobSteps("publish");
    const publishInstall = publishSteps.find((step) =>
      asString(step["run"]).startsWith("pnpm install "),
    );
    expect(asString(publishInstall?.["run"])).toContain("--frozen-lockfile");
    expect(asString(publishInstall?.["run"])).toContain("--ignore-scripts");
  });

  it("shards the test gate across the exact task set of `pnpm check`", () => {
    const testJob = asObject(jobs["test"]);
    expect(testJob["needs"]).toBe("release");
    expect(testJob["if"]).toBe("needs.release.outputs.pack-artifact-id != ''");
    expect(testJob["permissions"]).toEqual({ contents: "read" });

    const matrix = asObject(asObject(testJob["strategy"])["matrix"]);
    const legs = asList(matrix["include"]).map(asObject);
    expect(legs.length).toBeGreaterThan(1);

    const packages = workspacePackages();
    const rootTurbo = asObject(parseJson(read("turbo.json"))["tasks"]);
    const coveredRaw: Array<string> = [];
    for (const leg of legs) {
      coveredRaw.push(...coveredTasksForCommand(asString(leg["command"]), packages, rootTurbo));
    }

    // No task is duplicated across two legs.
    expect(new Set(coveredRaw).size).toBe(coveredRaw.length);

    // `gratos#test` is split by Vitest project; verify every project in vitest.config.ts is covered.
    const gratosVitest = read("packages/gratos/vitest.config.ts");
    const gratosParity = read("packages/gratos/vitest.parity.config.ts");
    const gratosProjects = [
      ...[...gratosVitest.matchAll(/name:\s*"([^"]+)"/g)].map((match) => match[1] ?? ""),
      ...[...gratosParity.matchAll(/name:\s*"([^"]+)"/g)].map((match) => match[1] ?? ""),
    ].toSorted();
    expect(gratosProjects).toEqual(["ts5", "ts7"]);

    const coveredProjects = coveredRaw
      .flatMap((task) =>
        task.startsWith("gratos#test:") ? [task.slice("gratos#test:".length)] : [],
      )
      .toSorted();
    expect(coveredProjects).toEqual(gratosProjects);

    // Collapse the covered `gratos#test:<project>` entries back to `gratos#test` and compare to `pnpm check`.
    const coveredTasks = new Set(
      coveredRaw.map((task) => (task.startsWith("gratos#test:") ? "gratos#test" : task)),
    );
    expect([...coveredTasks].toSorted()).toEqual([...expectedCheckTasks()].toSorted());
  });
});
