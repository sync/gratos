// Watches a running site through a deploy (docs/plan.html D8, "one real Railway deploy, with a
// subscription open and a page loading"):
//
//   DOCS_URL=https://gratos.dev DEPLOY_CHECK_SECONDS=600 node scripts/deploy-check.ts
//
// Until DEPLOY_CHECK_SECONDS pass (default 600), or Ctrl-C, it keeps two loops running against
// DOCS_URL, and starts the deploy meanwhile (by hand, or by merging to main):
// - pages: loads /docs/relay every 500 ms, and notes the build that answered (React Router's
//   manifest version in the HTML) and every status that is not 200;
// - subscriptions: one search subscription after another (the site's persisted
//   searchPaletteSubscription, as the palette sends it), each read to its end: `complete`, ended
//   without `event: complete` (closeStreams() ended it: the client subscribes again), a 503
//   SERVER_SHUTTING_DOWN (the old instance refused it: the client subscribes again), or a failure
//   (a status other than 200, or a `next` payload with GraphQL errors, even before `complete`:
//   scripts/subscriptionOutcome.ts).
// It prints each change of build as it happens, then a summary, and exits non-zero when a page
// failed or a subscription failed (an end without complete, and a 503, are what a deploy is
// expected to cause, and the client recovers from both).
import { getRequest } from "relay-runtime";

import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { subscriptionOutcome } from "./subscriptionOutcome.ts";

const base = process.env["DOCS_URL"] ?? "http://127.0.0.1:3000";
const seconds = Number(process.env["DEPLOY_CHECK_SECONDS"] ?? "600");
const deadline = performance.now() + seconds * 1000;
const started = Date.now();

const stamp = () => `+${((Date.now() - started) / 1000).toFixed(1)}s`;

let stopping = false;
process.once("SIGINT", () => {
  stopping = true;
});
const running = () => !stopping && performance.now() < deadline;
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const pages = { loads: 0, failures: [] as Array<string>, builds: [] as Array<string> };
const subscriptions = {
  completed: 0,
  endedEarly: 0,
  shuttingDown: 0,
  failures: [] as Array<string>,
};

const pageLoop = async () => {
  while (running()) {
    try {
      const response = await fetch(`${base}/docs/relay`, { signal: AbortSignal.timeout(20_000) });
      const html = await response.text();
      pages.loads += 1;
      if (response.status !== 200) {
        pages.failures.push(`${stamp()} HTTP ${response.status}`);
      }
      const build = /\/assets\/manifest-([^."]+)\.js/.exec(html)?.[1] ?? "unknown";
      if (pages.builds.at(-1) !== build) {
        pages.builds.push(build);
        process.stdout.write(`${stamp()} pages: build ${build}\n`);
      }
    } catch (error) {
      pages.failures.push(`${stamp()} ${String(error)}`);
    }
    await pause(500);
  }
};

const { params } = getRequest(searchPaletteSubscription);
const QUERIES = ["relay", "effect", "subscription", "defer", "stream"];

const subscriptionLoop = async () => {
  for (let index = 0; running(); index += 1) {
    try {
      const response = await fetch(`${base}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          documentId: params.id,
          operationName: params.name,
          variables: { query: QUERIES[index % QUERIES.length] },
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const outcome = subscriptionOutcome(response.status, await response.text());
      switch (outcome.kind) {
        case "shuttingDown":
          subscriptions.shuttingDown += 1;
          process.stdout.write(`${stamp()} subscriptions: 503 SERVER_SHUTTING_DOWN\n`);
          break;
        case "failed":
          subscriptions.failures.push(`${stamp()} ${outcome.reason}`);
          break;
        case "completed":
          subscriptions.completed += 1;
          break;
        case "endedEarly":
          subscriptions.endedEarly += 1;
          process.stdout.write(`${stamp()} subscriptions: ended without event: complete\n`);
          break;
      }
    } catch (error) {
      subscriptions.failures.push(`${stamp()} ${String(error)}`);
    }
    await pause(200);
  }
};

process.stdout.write(`Watching ${base} for ${seconds} s (Ctrl-C stops). Start the deploy now.\n`);
await Promise.all([pageLoop(), subscriptionLoop()]);
process.stdout.write(`${JSON.stringify({ base, pages, subscriptions }, null, 2)}\n`);
if (pages.failures.length > 0 || subscriptions.failures.length > 0) {
  process.exitCode = 1;
}
