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
// - A budget bounds the median of its kind's timings in the run: a slower dev loop moves them all,
//   while one save that a busy machine delayed (a parallel `pnpm check`) moves one. Each save is
//   held to SAVE_CAP_FACTOR times its budget, at least SAVE_CAP_FLOOR_MS, so one path that
//   regresses on its own still fails.
//
// Each can be overridden through the environment, which is how the split itself is checked:
// GRATOS_DEV_LATENCY_BUDGET_MS, GRATOS_DEV_RELOAD_BUDGET_MS and GRATOS_DEV_CORRECTNESS_BOUND_MS.

/** A restart's budget (M6). */
export const LATENCY_BUDGET_MS = 2000;
/** A reload's budget (S8). */
export const RELOAD_BUDGET_MS = 250;
export const CORRECTNESS_BOUND_MS = 10_000;
/** Each save's cap, as a multiple of its kind's budget (a restart's 8 s)... */
export const SAVE_CAP_FACTOR = 4;
/** ...and never under 1.5 s (a reload's), well above the 620 ms a parallel `pnpm check` caused. */
export const SAVE_CAP_FLOOR_MS = 1500;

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

/** The median of the timings of one kind (the mean of the middle two for an even count). */
export const medianMs = (
  timings: ReadonlyArray<DevLoopTiming>,
  kind: DevLoopTiming["kind"],
): number | undefined => {
  const sorted = timings
    .flatMap((timing) => (timing.kind === kind ? [timing.ms] : []))
    .toSorted((a, b) => a - b);
  if (sorted.length === 0) {
    return undefined;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/** One line per kind whose median is over its budget; empty when every median is within it. */
export const budgetMisses = (
  timings: ReadonlyArray<DevLoopTiming>,
  bounds: Pick<DevLoopBounds, "reloadBudgetMs" | "latencyBudgetMs">,
): Array<string> =>
  (
    [
      ["reload", bounds.reloadBudgetMs],
      ["restart", bounds.latencyBudgetMs],
    ] as const
  ).flatMap(([kind, budget]) => {
    const median = medianMs(timings, kind);
    return budget === undefined || median === undefined || median <= budget
      ? []
      : [`the median ${kind} took ${String(median)} ms, over its ${String(budget)} ms budget`];
  });

/** A save's cap where its kind's budget is asserted (see SAVE_CAP_FACTOR); `undefined` in CI. */
export const saveCapMs = (
  bounds: Pick<DevLoopBounds, "reloadBudgetMs" | "latencyBudgetMs">,
  kind: DevLoopTiming["kind"],
): number | undefined => {
  const budget = kind === "reload" ? bounds.reloadBudgetMs : bounds.latencyBudgetMs;
  return budget === undefined ? undefined : Math.max(budget * SAVE_CAP_FACTOR, SAVE_CAP_FLOOR_MS);
};
