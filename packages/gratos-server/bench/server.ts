// `pnpm --filter gratos-server bench:server`: a large query through handle(), with Effect resolvers
// and without (docs/plan.html "Faster everywhere", S5). 200 orders of 7 fields each: about 1,400
// fields, every one an Effect.sync in the "effect" variant (effectSchema and the effect() plugin,
// so each field runs on a fiber with its span), and a plain value in "plain". Each variant warms
// up, then times `--requests` requests one after the other, twice, in both orders, and reports
// the mean requests a second and median latency. It prints the result as JSON; `--out <file>`
// also writes it there, and with GITHUB_STEP_SUMMARY set, a summary is appended to it.
//
// The bounds are each variant's speed as a share of a yardstick's, which holds across runners:
// graphql-js running the plain variant's schema and query in the same process, without a server
// (docs/plan.html, "gqqql", G4). Compared with each other, one variant would fail its bound when
// only the other gets faster. Below a bound (BOUNDS: about 0.8 of what was measured when it was
// set), the bench exits 1; with `--warn-only` (CI's informational bench job) it prints a
// `::warning::` and exits 0.
import { appendFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { Effect } from "effect";

import { createServer, GqlError } from "../src/index.ts";
import type { GratosResolver, GratosSchema } from "../src/index.ts";
import { effect, effectSchema } from "../src/effect/index.ts";
import { graphqlJsSchema, runGraphqlJs } from "../test/comparison/graphqlJs.ts";

/** Each variant's requests a second, as a share of the yardstick's, at least. */
export const BOUNDS = { plain: 1.6, effect: 0.22 } as const;

const ORDERS = 200;
const FIELDS = ["id", "total", "status", "customer", "note", "currency", "placedAt"] as const;

const SDL = `
type Query { orders(first: Int!): [Order!]! }
type Order { ${FIELDS.map((field) => `${field}: String!`).join(" ")} }
`;
const QUERY = `query Large { orders(first: ${String(ORDERS)}) { ${FIELDS.join(" ")} } }`;

type Variant = "effect" | "plain";
type Measured = Variant | "graphql-js";

const schemaFor = (variant: Measured): GratosSchema => {
  const schema: GratosSchema = {
    typeDefs: SDL,
    fields: {
      "Query.orders": { resolve: () => Array.from({ length: ORDERS }, (_, index) => ({ index })) },
      ...Object.fromEntries(
        FIELDS.map((field) => {
          const value = (source: { readonly index: number }) => `${field}-${String(source.index)}`;
          const resolve: GratosResolver =
            variant === "effect"
              ? (source: { readonly index: number }) => Effect.sync(() => value(source))
              : value;
          return [`Order.${field}`, { resolve }];
        }),
      ),
    },
  };
  // No resolver here fails with a typed error: every failure is a defect.
  return variant === "effect"
    ? effectSchema(schema, {
        failure: () => new GqlError("unused"),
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

/** One request, answered and checked. */
const answerer = (variant: Measured): (() => Promise<void>) => {
  const schema = schemaFor(variant);
  if (variant === "graphql-js") {
    const built = graphqlJsSchema(schema);
    return async () => {
      const text = JSON.stringify(await runGraphqlJs(built, { query: QUERY }));
      if (text.includes('"errors"')) {
        throw new Error(`${variant}: ${text.slice(0, 200)}`);
      }
    };
  }
  const server = createServer({
    schema,
    context: () => ({}),
    plugins: variant === "effect" ? [effect()] : [],
    logger: { warn: () => {}, error: () => {} },
  });
  return async () => {
    const response = await server.handle(request());
    const text = await response.text();
    if (response.status !== 200 || text.includes('"errors"')) {
      throw new Error(`${variant}: ${String(response.status)} ${text.slice(0, 200)}`);
    }
  };
};

const measure = async (variant: Measured, requests: number) => {
  const once = answerer(variant);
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
// Each runs twice, in both orders, so none gets the process's warm-up alone; its result is the mean
// of its two runs.
const order = ["graphql-js", "plain", "effect"] as const;
const measured: Array<Awaited<ReturnType<typeof measure>>> = [];
for (const variant of [...order, ...order.toReversed()]) {
  measured.push(await measure(variant, requests));
}
const mean = (variant: Measured) => {
  const both = measured.filter((run) => run.variant === variant);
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
const yardstick = mean("graphql-js");
const runs = (["plain", "effect"] as const).map((variant) => {
  const run = mean(variant);
  const versusGraphqlJs = run.exactPerSecond / yardstick.exactPerSecond;
  return {
    ...run,
    // Rounded for the report only: the bound is checked on the ratio itself.
    versusGraphqlJs: Math.round(versusGraphqlJs * 100) / 100,
    bound: BOUNDS[variant],
    withinBound: versusGraphqlJs >= BOUNDS[variant],
  };
});
const result = {
  query: `${String(ORDERS)} orders x ${String(FIELDS.length)} fields`,
  yardstick,
  runs,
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
      `graphql-js alone, with plain resolvers: ${String(yardstick.requestsPerSecond)} req/s.`,
      "",
      "| Resolvers | req/s | median | against graphql-js | bound |",
      "| --- | --: | --: | --: | --: |",
      ...runs.map(
        (run) =>
          `| ${run.variant} | ${String(run.requestsPerSecond)} | ${String(run.medianMs)} ms | ${String(run.versusGraphqlJs)} | ${String(run.bound)} |`,
      ),
      "",
    ].join("\n"),
  );
}
for (const run of runs.filter(({ withinBound }) => !withinBound)) {
  const message = `${run.variant} resolvers ran at ${String(run.versusGraphqlJs)} of graphql-js, under the bound of ${String(run.bound)}`;
  if (values["warn-only"]) {
    process.stdout.write(`::warning::${message}\n`);
  } else {
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
