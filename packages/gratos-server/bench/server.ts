// `pnpm --filter gratos-server bench:server`: a large query through handle(), with Effect resolvers
// and without (docs/plan.html "Faster everywhere", S5). 200 orders of 7 fields each: about 1,400
// fields, every one an Effect.sync in the "effect" variant (effectSchema and the effect() plugin,
// so each field runs on a fiber with its span), and a plain value in "plain". Each variant warms
// up, then times `--requests` requests one after the other, twice, in both orders, and reports
// the mean requests a second and median latency. It prints the result as JSON; `--out <file>`
// also writes it there, and with GITHUB_STEP_SUMMARY set, a summary is appended to it.
//
// The bound is the Effect variant's speed as a share of the plain one's, which holds across
// runners: at least BOUND_EFFECT_VERSUS_PLAIN (0.15 locally after S5, 0.10 before). Below it, the
// bench exits 1; with `--warn-only` (CI's informational bench job) it prints a `::warning::` and
// exits 0.
import { appendFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { Effect } from "effect";
import { buildSchema, GraphQLError, isObjectType } from "graphql";
import type { GraphQLFieldResolver, GraphQLSchema } from "graphql";

import { createServer } from "../src/index.ts";
import { effect, effectSchema } from "../src/effect/index.ts";

/** The Effect variant's requests a second, as a share of the plain variant's, at least. */
export const BOUND_EFFECT_VERSUS_PLAIN = 0.12;

const ORDERS = 200;
const FIELDS = ["id", "total", "status", "customer", "note", "currency", "placedAt"] as const;

const SDL = `
type Query { orders(first: Int!): [Order!]! }
type Order { ${FIELDS.map((field) => `${field}: String!`).join(" ")} }
`;
const QUERY = `query Large { orders(first: ${String(ORDERS)}) { ${FIELDS.join(" ")} } }`;

type Variant = "effect" | "plain";

const schemaFor = (variant: Variant): GraphQLSchema => {
  const schema = buildSchema(SDL);
  const order = schema.getType("Order");
  const query = schema.getType("Query");
  if (!isObjectType(order) || !isObjectType(query)) {
    throw new Error("unexpected schema");
  }
  const orders = query.getFields()["orders"];
  if (orders === undefined) {
    throw new Error("no Query.orders");
  }
  orders.resolve = () => Array.from({ length: ORDERS }, (_, index) => ({ index }));
  for (const field of FIELDS) {
    const resolve: GraphQLFieldResolver<{ readonly index: number }, unknown> =
      variant === "effect"
        ? (source) => Effect.sync(() => `${field}-${String(source.index)}`)
        : (source) => `${field}-${String(source.index)}`;
    const definition = order.getFields()[field];
    if (definition !== undefined) {
      definition.resolve = resolve;
    }
  }
  // No resolver here fails with a typed error: every failure is a defect.
  return variant === "effect"
    ? effectSchema(schema, {
        failure: () => new GraphQLError("unused"),
        isFailure: (_error): _error is never => false,
      })
    : schema;
};

const request = () =>
  new Request("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/graphql-response+json" },
    body: JSON.stringify({ query: QUERY }),
  });

const median = (values: ReadonlyArray<number>): number => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const measure = async (variant: Variant, requests: number) => {
  const server = createServer({
    schema: schemaFor(variant),
    context: () => ({}),
    plugins: variant === "effect" ? [effect()] : [],
    logger: { warn: () => {}, error: () => {} },
  });
  const once = async () => {
    const response = await server.handle(request());
    const text = await response.text();
    if (response.status !== 200 || text.includes('"errors"')) {
      throw new Error(`${variant}: ${String(response.status)} ${text.slice(0, 200)}`);
    }
  };
  for (let i = 0; i < Math.min(100, requests); i++) {
    await once();
  }
  const times: Array<number> = [];
  const start = performance.now();
  for (let i = 0; i < requests; i++) {
    const t0 = performance.now();
    await once();
    times.push(performance.now() - t0);
  }
  const ms = performance.now() - start;
  return {
    variant,
    requests,
    /** Unrounded, for the bound; requestsPerSecond is for the report. */
    exactPerSecond: (requests / ms) * 1000,
    requestsPerSecond: Math.round((requests / ms) * 1000),
    medianMs: Math.round(median(times) * 1000) / 1000,
  };
};

const { values } = parseArgs({
  options: {
    requests: { type: "string", default: "300" },
    out: { type: "string" },
    "warn-only": { type: "boolean", default: false },
  },
});
const requests = Number(values.requests);
if (!Number.isSafeInteger(requests) || requests <= 0) {
  throw new Error(`--requests must be a positive whole number, not ${values.requests}`);
}
// Each variant runs twice, in both orders (plain then Effect, Effect then plain), so neither gets
// the process's warm-up alone; each variant's result is the mean of its two runs.
const first = [await measure("plain", requests), await measure("effect", requests)];
const second = [await measure("effect", requests), await measure("plain", requests)];
const mean = (variant: Variant) => {
  const both = [...first, ...second].filter((run) => run.variant === variant);
  const exactPerSecond = both.reduce((sum, run) => sum + run.exactPerSecond, 0) / both.length;
  return {
    variant,
    requests,
    exactPerSecond,
    requestsPerSecond: Math.round(exactPerSecond),
    medianMs:
      Math.round((both.reduce((sum, run) => sum + run.medianMs, 0) / both.length) * 1000) / 1000,
  };
};
const [plain, effectRun] = [mean("plain"), mean("effect")];
const runs = [plain, effectRun];
const ratio = effectRun.exactPerSecond / plain.exactPerSecond;
// Rounded for the report only: the bound is checked on the ratio itself.
const effectVersusPlain = Math.round(ratio * 100) / 100;
const result = {
  query: `${String(ORDERS)} orders x ${String(FIELDS.length)} fields`,
  runs,
  effectVersusPlain,
  bound: BOUND_EFFECT_VERSUS_PLAIN,
  withinBound: ratio >= BOUND_EFFECT_VERSUS_PLAIN,
};
const json = `${JSON.stringify(result, null, 2)}\n`;
process.stdout.write(json);
if (values.out !== undefined) {
  writeFileSync(values.out, json);
}
const summaryFile = process.env["GITHUB_STEP_SUMMARY"];
if (summaryFile !== undefined) {
  appendFileSync(
    summaryFile,
    [
      "### Server: a large query through handle()",
      "",
      `${result.query}, ${String(requests)} requests one after the other.`,
      "",
      `Effect against plain: ${String(effectVersusPlain)} (bound: at least ${String(BOUND_EFFECT_VERSUS_PLAIN)}).`,
      "",
      "| Resolvers | req/s | median |",
      "| --- | --: | --: |",
      ...runs.map(
        (run) =>
          `| ${run.variant} | ${String(run.requestsPerSecond)} | ${String(run.medianMs)} ms |`,
      ),
      "",
    ].join("\n"),
  );
}
if (!result.withinBound) {
  const message = `Effect resolvers ran at ${String(effectVersusPlain)} of plain ones, under the bound of ${String(BOUND_EFFECT_VERSUS_PLAIN)}`;
  if (values["warn-only"]) {
    process.stdout.write(`::warning::${message}\n`);
  } else {
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
