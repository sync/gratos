// `pnpm --filter gratos-server bench:startup`: what an app pays for its schema each time it starts:
// getSchema() then createServer(), for the orders example and the docs site (docs/plan.html,
// "gqqql", G4 "Speed"). It makes `--calls` servers of each, after a warm-up, and prints the mean and
// median milliseconds of one as JSON. It has no bound: compare it with another commit's.
import { join } from "node:path";
import { parseArgs } from "node:util";

import { createServer } from "../src/index.ts";
import type { GratosSchema } from "../src/index.ts";

const { values } = parseArgs({ options: { calls: { type: "string", default: "100" } } });
const calls = Number(values.calls);
if (!Number.isSafeInteger(calls) || calls <= 0) {
  throw new Error(`--calls must be a positive whole number, not ${values.calls}`);
}

const round = (ms: number): number => Math.round(ms * 1000) / 1000;

const results = [];
for (const app of ["examples/orders", "apps/docs"]) {
  const file = join(import.meta.dirname, "../../..", app, "src/generated/schema.ts");
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- the app's generated module.
  const { getSchema }: { getSchema: () => GratosSchema } = await import(file);
  const times = Array.from({ length: calls + 20 }, () => {
    const start = performance.now();
    createServer({ schema: getSchema() });
    return performance.now() - start;
  }).slice(20);
  const sorted = times.toSorted((a, b) => a - b);
  const middle = [sorted[Math.floor((calls - 1) / 2)] ?? 0, sorted[Math.floor(calls / 2)] ?? 0];
  results.push({
    app,
    calls,
    meanMs: round(times.reduce((sum, ms) => sum + ms, 0) / calls),
    medianMs: round(((middle[0] ?? 0) + (middle[1] ?? 0)) / 2),
  });
}
process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
