// The dev loop's time bounds (docs/plan.html M6, amended by F3 and by "Faster everywhere", S8):
// behaviour is required, latency is reported.
//
// - The correctness bound (10 s) is asserted everywhere: a save that is never answered, or only
//   after a stall, fails the required check.
// - The latency budgets are asserted only when CI is unset: 250 ms save-to-first-good-response
//   for a reload in place (S8), and M6's 2 s for a restart (the fallback, and `--restart`). A
//   shared runner missed M6's budget twice in one run with no code change, so in CI the latency
//   is measured and reported by the informational bench job instead (.github/workflows/ci.yml):
//   dev.test.ts writes its timings to the file named by GRATOS_DEV_TIMINGS_FILE.
//
// Each can be overridden through the environment, which is how the split itself is checked:
// GRATOS_DEV_LATENCY_BUDGET_MS, GRATOS_DEV_RELOAD_BUDGET_MS and GRATOS_DEV_CORRECTNESS_BOUND_MS.

/** A restart's budget (M6). */
export const LATENCY_BUDGET_MS = 2000;
/** A reload's budget (S8). */
export const RELOAD_BUDGET_MS = 250;
export const CORRECTNESS_BOUND_MS = 10_000;

export interface DevLoopBounds {
  /** A restart's save-to-first-good-response, asserted; `undefined` in CI, where it is reported. */
  readonly latencyBudgetMs: number | undefined;
  /** A reload's save-to-first-good-response, asserted; `undefined` in CI, where it is reported. */
  readonly reloadBudgetMs: number | undefined;
  /** Save-to-first-good-response, asserted everywhere. */
  readonly correctnessBoundMs: number;
  /** Where to write the timings, if anywhere. */
  readonly timingsFile: string | undefined;
}

type Env = Readonly<Record<string, string | undefined>>;

const isSet = (value: string | undefined): value is string => value !== undefined && value !== "";

const milliseconds = (env: Env, name: string, fallback: number): number => {
  const raw = env[name];
  if (!isSet(raw)) {
    return fallback;
  }
  const value = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || !(value > 0)) {
    throw new Error(
      `${name} must be a positive number of milliseconds, got ${JSON.stringify(raw)}`,
    );
  }
  return value;
};

export const devLoopBounds = (env: Env): DevLoopBounds => ({
  latencyBudgetMs: isSet(env["CI"])
    ? undefined
    : milliseconds(env, "GRATOS_DEV_LATENCY_BUDGET_MS", LATENCY_BUDGET_MS),
  reloadBudgetMs: isSet(env["CI"])
    ? undefined
    : milliseconds(env, "GRATOS_DEV_RELOAD_BUDGET_MS", RELOAD_BUDGET_MS),
  correctnessBoundMs: milliseconds(env, "GRATOS_DEV_CORRECTNESS_BOUND_MS", CORRECTNESS_BOUND_MS),
  timingsFile: isSet(env["GRATOS_DEV_TIMINGS_FILE"]) ? env["GRATOS_DEV_TIMINGS_FILE"] : undefined,
});

/** One measured save-to-first-good-response: a reload in place, or a restart. */
export interface DevLoopTiming {
  readonly name: string;
  readonly ms: number;
  readonly kind: "reload" | "restart";
}

/** The file the bench job reads (packages/gratos/bench/report.ts). */
export const timingsReport = (timings: ReadonlyArray<DevLoopTiming>): string =>
  `${JSON.stringify({ timings }, null, 2)}\n`;
