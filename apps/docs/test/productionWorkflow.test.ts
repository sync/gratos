// The production deploy's ordering (docs/plan.html D8, "Railway"; .github/workflows/
// docs-production.yml): every run of the workflow waits in one shared concurrency group with
// `queue: max`, so deploys run one at a time and none cancels or replaces another; and the deploy
// job checks that its commit is still main's head immediately before each step that changes
// Railway (the apply, right after the plan, and the upload), so a run that leaves the queue after
// a newer commit's stops before it changes anything. The run ends only once gratos.dev's /healthz
// reports its commit, which the upload carries (apps/docs/deploy-commit.txt, src/host/commit.ts):
// `railway up --ci` can exit 0 before its deployment's verdict. The workflow is read as text,
// step by step (actionlint and action-validator predate `queue` and reject it:
// .railway/README.md).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { COMMIT_FILE } from "../src/host/commit.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), "utf8");

const workflow = read(".github/workflows/docs-production.yml");
const preview = read(".github/workflows/docs-preview.yml");

/** The commit file, from the repository's root. */
const commitFile = `apps/docs/${COMMIT_FILE}`;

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

/** The commit the step writes into the upload, before `railway up` in the same script. */
const writesCommitBeforeUpload = (step: string, commit: string) => {
  const write = step.indexOf(`printf '%s\\n' "${commit}" > ${commitFile}`);
  expect(write, step).toBeGreaterThan(-1);
  expect(step.indexOf("railway up ")).toBeGreaterThan(write);
};

/** The step polls `url`/healthz until it reports $COMMIT, and /docs/relay answers, for 15 min. */
const waitsForCommit = (step: string, url: string) => {
  expect(step).toContain(`curl -fsS --max-time 10 "${url}/healthz"`);
  expect(step).toContain("jq -r .commit");
  expect(step).toContain(
    `if [ "$served" = "$COMMIT" ] && curl -fsS --max-time 10 -o /dev/null "${url}/docs/relay"; then`,
  );
  expect(step).toContain("deadline=$((SECONDS + 900))");
  expect(step).toMatch(
    /if \[ "\$SECONDS" -ge "\$deadline" \]; then\n.*not \$COMMIT.*\n\s+exit 1\n/,
  );
  expect(step).toContain("timeout-minutes: 20");
};

describe("the deployed commit", () => {
  it("ends the deploy only once gratos.dev serves the uploaded commit", () => {
    const all = steps(job("deploy"));
    const upload = stepWith(all, "railway up ");
    const deploy = all[upload] ?? "";
    expect(deploy).toContain("COMMIT: ${{ github.event.workflow_run.head_sha }}");
    expect(deploy).toContain('test "$(git rev-parse HEAD)" = "$COMMIT"');
    writesCommitBeforeUpload(deploy, "$COMMIT");
    // The last step, right after the upload, under the same head check, for the same commit.
    expect(all).toHaveLength(upload + 2);
    const check = all[upload + 1] ?? "";
    expect(check).toContain("if: steps.deploy-head.outputs.deploy == 'true'");
    expect(check).toContain("COMMIT: ${{ github.event.workflow_run.head_sha }}");
    waitsForCommit(check, "$SITE_URL");
    // The job outlasts the upload's build and the check's 15 minutes.
    expect(job("deploy")).toContain("timeout-minutes: 45");
  });

  it("waits for its own commit in the preview too", () => {
    const all = steps(job("deploy", preview));
    const upload = stepWith(all, "railway up ");
    const deploy = all[upload] ?? "";
    expect(idOf(deploy)).toBe("deploy");
    expect(deploy).toContain("commit=$(git rev-parse HEAD)");
    writesCommitBeforeUpload(deploy, "$commit");
    expect(deploy).toContain('echo "commit=$commit" >> "$GITHUB_OUTPUT"');
    const check = all[stepWith(all, '"$URL/healthz"')] ?? "";
    expect(check).toContain("COMMIT: ${{ steps.deploy.outputs.commit }}");
    waitsForCommit(check, "$URL");
  });

  it("is uploaded and copied into the image, and never committed", () => {
    // No ignore file drops it from `railway up`'s tarball (.gitignore and .railwayignore, the
    // CLI's rules) or from the Docker build's context (.dockerignore). A global excludes file
    // never applies: core.excludesFile is the file under test, or none.
    const ignoredBy = (excludes: string): boolean => {
      const { status, stderr } = spawnSync(
        "git",
        ["-c", `core.excludesFile=${excludes}`, "check-ignore", "--no-index", "-q", commitFile],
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
    const tracked = execFileSync("git", ["ls-files", "--", commitFile], {
      cwd: root,
      encoding: "utf8",
    });
    expect(tracked).toBe("");
    // The build stage keeps it when it is there, and the runtime copies what it kept.
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain(`if [ -f ${commitFile} ]; then cp ${commitFile} /deploy/; fi`);
    expect(dockerfile).toContain("COPY --from=build /deploy/ apps/docs/");
  });
});
