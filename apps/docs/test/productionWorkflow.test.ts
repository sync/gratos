// The production deploy's ordering (docs/plan.html D8, "Railway"; .github/workflows/
// docs-production.yml): every run of the workflow waits in one shared concurrency group with
// `queue: max`, so deploys run one at a time and none cancels or replaces another; and the deploy
// job checks that its commit is still main's head immediately before each step that changes
// Railway (the apply, right after the plan, and the upload), so a run that leaves the queue after
// a newer commit's stops before it changes anything. The workflow is read as text, step by step
// (actionlint and action-validator predate `queue` and reject it: .railway/README.md).
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../../../.github/workflows/docs-production.yml", import.meta.url),
  "utf8",
);

/** The text of a top-level job (`  <name>:` up to the next job). */
const job = (name: string): string => {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  if (start === -1) {
    throw new Error(`no job ${name}`);
  }
  const rest = workflow.slice(start + 1);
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
