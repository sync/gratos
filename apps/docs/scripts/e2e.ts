// `pnpm test:e2e`: the browser tests as two Playwright invocations, one after the other
// (playwright.config.ts, docs/plan.html "Faster everywhere", S3): the `parallel` project on 4
// workers, then the `serial` one on 1 worker, alone against the server. Arguments go to both, so
// `pnpm test:e2e e2e/site.spec.ts` or `-g <title>` work as with plain `playwright test`; with
// arguments, an invocation whose project they match nothing in passes (--pass-with-no-tests).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const playwright = fileURLToPath(new URL("../node_modules/.bin/playwright", import.meta.url));
const args = process.argv.slice(2);
const filtered = args.length > 0 ? ["--pass-with-no-tests"] : [];

for (const project of [
  ["--project=parallel", "--workers=4"],
  ["--project=serial", "--workers=1"],
]) {
  const { status } = spawnSync(playwright, ["test", ...project, ...filtered, ...args], {
    stdio: "inherit",
  });
  if (status !== 0) {
    process.exitCode = status ?? 1;
    break;
  }
}
