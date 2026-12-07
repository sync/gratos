// `pnpm test:e2e`: the browser tests (playwright.config.ts, docs/plan.html "Faster everywhere",
// S3). With no arguments, for local runs: two Playwright invocations, one after the other, the
// `parallel` project on 4 workers, then the `serial` one on 1 worker, alone against the server;
// it stops at the first that fails. With arguments (CI's sharded matrix legs, a spec file,
// -g <title>, --last-failed, …): one plain `playwright test` with them, as before the split: on
// the config's single worker unless the arguments ask for more (--workers), a filter that matches
// nothing fails, and no spec runs twice.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const playwright = fileURLToPath(new URL("../node_modules/.bin/playwright", import.meta.url));
const args = process.argv.slice(2);

const runs =
  args.length > 0
    ? [args]
    : [
        ["--project=parallel", "--workers=4"],
        ["--project=serial", "--workers=1"],
      ];
for (const run of runs) {
  const { status } = spawnSync(playwright, ["test", ...run], { stdio: "inherit" });
  if (status !== 0) {
    process.exitCode = status ?? 1;
    break;
  }
}
