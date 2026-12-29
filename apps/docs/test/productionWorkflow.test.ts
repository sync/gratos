// The production deploy's ordering (docs/plan.html D8, "Railway"; .github/workflows/
// docs-production.yml): every run of the workflow waits in one shared concurrency group with
// `queue: max`, so deploys run one at a time and none cancels or replaces another; and the deploy
// job checks that its commit is still main's head immediately before each step that changes
// Railway (the apply, right after the plan, and the upload), so a run that leaves the queue after
// a newer commit's stops before it changes anything. The run ends only once gratos.dev's /healthz
// reports its commit and its run's deploy id, which the upload carries (apps/docs/deploy.json,
// src/host/deployment.ts): `railway up --ci` can exit 0 before its deployment's verdict, and on a
// re-run of the live commit, the old instance already reports that commit. The workflow is read
// as text, step by step (actionlint and action-validator predate `queue` and reject it:
// .railway/README.md); the last checks parse every workflow as YAML, as GitHub does.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { DEPLOYMENT_FILE } from "../src/host/deployment.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), "utf8");

const workflow = read(".github/workflows/docs-production.yml");
const preview = read(".github/workflows/docs-preview.yml");

/** The deployment file, from the repository's root. */
const deploymentFile = `apps/docs/${DEPLOYMENT_FILE}`;

/** The run's deploy id, unique to each run and each re-run of it. */
const DEPLOY_ENV = "DEPLOY: ${{ github.run_id }}-${{ github.run_attempt }}";

/** The text of a top-level job (`  <name>:` up to the next job). */
const job = (name: string, text = workflow): string => {
  const start = text.indexOf(`\n  ${name}:\n`);
  if (start === -1) {
    throw new Error(`no job ${name}`);
  }
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

/** The steps of a job, each as its text. */
const steps = (text: string): ReadonlyArray<string> =>
  text
    .slice(text.indexOf("\n    steps:\n"))
    .split(/\n {6}- /)
    .slice(1);

const HEAD_CHECK = 'gh api "repos/${GITHUB_REPOSITORY}/git/ref/heads/main"';

/** The id of a step, if it has one. */
const idOf = (step: string): string | undefined => /\n {8}id: ([\w-]+)/.exec(step)?.[1];

/** The index of the one step whose text includes `marker`. */
const stepWith = (all: ReadonlyArray<string>, marker: string): number => {
  const found = all.flatMap((step, index) => (step.includes(marker) ? [index] : []));
  expect(found, marker).toHaveLength(1);
  return found[0] ?? -1;
};

/** The step right before `index` checks main's head, and the step at `index` runs only if it passed. */
const checkedRightBefore = (all: ReadonlyArray<string>, index: number) => {
  const check = all[index - 1] ?? "";
  expect(check).toContain(HEAD_CHECK);
  const id = idOf(check);
  expect(id).toBeDefined();
  expect(all[index]).toContain(`if: steps.${id ?? ""}.outputs.deploy == 'true'`);
};

describe("docs-production.yml", () => {
  it("runs every deploy in one shared queue, one at a time, none cancelled", () => {
    // The workflow's own concurrency, at the top level, before the jobs.
    const top = workflow.slice(0, workflow.indexOf("\njobs:\n"));
    const block = /\nconcurrency:\n((?: {2}.+\n)+)/.exec(top)?.[1];
    expect(block).toBeDefined();
    const keys = Object.fromEntries(
      (block ?? "").split("\n").flatMap((line) => {
        const entry = /^ {2}([\w-]+): (.+)$/.exec(line);
        return entry === null ? [] : [[entry[1], entry[2]]];
      }),
    );
    // One group for every run (no commit in its name), and a queue: no run replaces another.
    expect(keys).toEqual({
      group: "docs-production",
      "cancel-in-progress": "false",
      queue: "max",
    });
    // No other group anywhere (no job-level group), and nothing cancels in progress.
    expect(workflow.match(/^\s*concurrency:/gm)).toHaveLength(1);
    expect(workflow).not.toMatch(/cancel-in-progress: true/);
  });

  it("checks main's head right after the plan, before the apply", () => {
    const all = steps(job("deploy"));
    const plan = stepWith(all, "railway config plan");
    const apply = stepWith(all, "railway config apply");
    expect(apply).toBe(plan + 2);
    checkedRightBefore(all, apply);
  });

  it("checks main's head right before the upload", () => {
    const all = steps(job("deploy"));
    checkedRightBefore(all, stepWith(all, "railway up "));
  });
});

/**
 * The step writes the deployment (`commit`, its commit; the run's deploy id) into the upload,
 * before `railway up` in the same script.
 */
const writesDeploymentBeforeUpload = (step: string, commit: string) => {
  expect(step).toContain(DEPLOY_ENV);
  const write = step.indexOf(
    `jq -n --arg commit "${commit}" --arg deploy "$DEPLOY" '{$commit, $deploy}' > ${deploymentFile}`,
  );
  expect(write, step).toBeGreaterThan(-1);
  expect(step.indexOf("railway up ")).toBeGreaterThan(write);
};

/**
 * The step polls `url`/healthz until it reports both $COMMIT and $DEPLOY (the commit alone would
 * pass at once on a re-run of the live commit), and /docs/relay answers, for 15 minutes.
 */
const waitsForDeployment = (step: string, url: string) => {
  expect(step).toContain(DEPLOY_ENV);
  expect(step).toContain(`curl -fsS --max-time 10 "${url}/healthz"`);
  expect(step).toContain(`jq -r '"\\(.commit) \\(.deploy)"'`);
  expect(step).toContain(
    `if [ "$served" = "$COMMIT $DEPLOY" ] && curl -fsS --max-time 10 -o /dev/null "${url}/docs/relay"; then`,
  );
  expect(step).not.toContain("jq -r .commit");
  expect(step).toContain("deadline=$((SECONDS + 900))");
  expect(step).toMatch(
    /if \[ "\$SECONDS" -ge "\$deadline" \]; then\n.*not \$COMMIT \$DEPLOY.*\n\s+exit 1\n/,
  );
  expect(step).toContain("timeout-minutes: 20");
};

describe("the deployed commit and deploy id", () => {
  it("ends the deploy only once gratos.dev serves this run's upload", () => {
    const all = steps(job("deploy"));
    const upload = stepWith(all, "railway up ");
    const deploy = all[upload] ?? "";
    expect(deploy).toContain("COMMIT: ${{ github.event.workflow_run.head_sha }}");
    expect(deploy).toContain('test "$(git rev-parse HEAD)" = "$COMMIT"');
    writesDeploymentBeforeUpload(deploy, "$COMMIT");
    // The last step, right after the upload, under the same head check, for the same commit and
    // the same run.
    expect(all).toHaveLength(upload + 2);
    const check = all[upload + 1] ?? "";
    expect(check).toContain("if: steps.deploy-head.outputs.deploy == 'true'");
    expect(check).toContain("COMMIT: ${{ github.event.workflow_run.head_sha }}");
    waitsForDeployment(check, "$SITE_URL");
    // The job outlasts the upload's build and the check's 15 minutes.
    expect(job("deploy")).toContain("timeout-minutes: 45");
  });

  it("waits for its own upload in the preview too", () => {
    const all = steps(job("deploy", preview));
    const upload = stepWith(all, "railway up ");
    const deploy = all[upload] ?? "";
    expect(idOf(deploy)).toBe("deploy");
    expect(deploy).toContain("commit=$(git rev-parse HEAD)");
    writesDeploymentBeforeUpload(deploy, "$commit");
    expect(deploy).toContain('echo "commit=$commit" >> "$GITHUB_OUTPUT"');
    const check = all[stepWith(all, '"$URL/healthz"')] ?? "";
    expect(check).toContain("COMMIT: ${{ steps.deploy.outputs.commit }}");
    waitsForDeployment(check, "$URL");
  });

  it("is uploaded and copied into the image, and never committed", () => {
    // No ignore file drops it from `railway up`'s tarball (.gitignore and .railwayignore, the
    // CLI's rules) or from the Docker build's context (.dockerignore). A global excludes file
    // never applies: core.excludesFile is the file under test, or none.
    const ignoredBy = (excludes: string): boolean => {
      const { status, stderr } = spawnSync(
        "git",
        ["-c", `core.excludesFile=${excludes}`, "check-ignore", "--no-index", "-q", deploymentFile],
        { cwd: root, encoding: "utf8" },
      );
      // 0: ignored, 1: not ignored; anything else is git failing.
      if (status !== 0 && status !== 1) {
        throw new Error(`git check-ignore failed (${String(status)}): ${stderr}`);
      }
      return status === 0;
    };
    expect(ignoredBy("/dev/null")).toBe(false);
    for (const file of [".dockerignore", ".railwayignore"]) {
      if (existsSync(new URL(file, root))) {
        expect(ignoredBy(file), file).toBe(false);
      }
    }
    const tracked = execFileSync("git", ["ls-files", "--", deploymentFile], {
      cwd: root,
      encoding: "utf8",
    });
    expect(tracked).toBe("");
    // The build stage keeps it when it is there, and the runtime copies what it kept.
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain(
      `if [ -f ${deploymentFile} ]; then cp ${deploymentFile} /deploy/; fi`,
    );
    expect(dockerfile).toContain("COPY --from=build /deploy/ apps/docs/");
  });
});

/** Every string in a parsed YAML value, with its path. */
const strings = (value: unknown, path = ""): ReadonlyArray<readonly [string, string]> => {
  if (typeof value === "string") {
    return [[path, value]];
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => strings(child, `${path}.${key}`));
  }
  return [];
};

describe("the workflows, parsed as YAML", () => {
  it("keeps every expression whole: a ` #` in a plain scalar would start a comment", () => {
    const dir = new URL(".github/workflows/", root);
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".yml"))) {
      for (const [path, value] of strings(parse(read(`.github/workflows/${file}`)))) {
        const opened = value.split("${{").length - 1;
        expect(value.split("}}").length - 1, `${file}${path}`).toBe(opened);
      }
    }
  });

  it("pins every action to a commit, with its version in a comment", () => {
    const dir = new URL(".github/workflows/", root);
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".yml"))) {
      for (const use of read(`.github/workflows/${file}`).match(/\buses: .*/g) ?? []) {
        expect(use, file).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      }
    }
  });

  it("binds the production deploy job, and only it, to the production environment", () => {
    const parsed: unknown = parse(workflow);
    const jobs =
      typeof parsed === "object" && parsed !== null && "jobs" in parsed ? parsed.jobs : undefined;
    expect(jobs).toMatchObject({
      deploy: { environment: { name: "production", url: "https://gratos.dev" } },
    });
    expect(jobs).not.toHaveProperty(["eligible", "environment"]);
    // The job without it reads no secret.
    expect(job("eligible")).not.toContain("secrets.");
  });

  it("gives the preview's upload its whole message", () => {
    const parsed: unknown = parse(preview);
    const deploy = strings(parsed).find(([path]) => path.endsWith(".env.MESSAGE"));
    expect(deploy?.[1]).toBe(
      "${{ github.event_name == 'push' && github.sha || format('PR #{0} at {1}', github.event.pull_request.number, github.event.pull_request.head.sha) }}",
    );
  });
});
