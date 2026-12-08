// Which dev-loop bounds apply (support/budget.ts, docs/plan.html F3): the latency budget only when
// CI is unset, the correctness bound everywhere. dev.test.ts asserts whatever this returns.
import { describe, expect, it } from "vitest";

import {
  budgetMisses,
  CORRECTNESS_BOUND_MS,
  devLoopBounds,
  LATENCY_BUDGET_MS,
  medianMs,
  RELOAD_BUDGET_MS,
  SAVE_CAP_FACTOR,
  SAVE_CAP_FLOOR_MS,
  saveCapMs,
} from "./support/budget.ts";
import type { DevLoopTiming } from "./support/budget.ts";

describe("dev-loop bounds", () => {
  it("assert the 2 s restart budget, the 250 ms reload budget and the 10 s correctness bound when CI is unset", () => {
    expect(LATENCY_BUDGET_MS).toBe(2000);
    expect(RELOAD_BUDGET_MS).toBe(250);
    expect(CORRECTNESS_BOUND_MS).toBe(10_000);
    expect(devLoopBounds({})).toEqual({
      latencyBudgetMs: 2000,
      reloadBudgetMs: 250,
      correctnessBoundMs: 10_000,
      timingsFile: undefined,
    });
    expect(devLoopBounds({ CI: "" }).latencyBudgetMs).toBe(2000);
    expect(devLoopBounds({ CI: "" }).reloadBudgetMs).toBe(250);
  });

  it("only report the latency in CI, whatever its budget is set to", () => {
    expect(
      devLoopBounds({
        CI: "true",
        GRATOS_DEV_LATENCY_BUDGET_MS: "1",
        GRATOS_DEV_RELOAD_BUDGET_MS: "1",
      }),
    ).toEqual({
      latencyBudgetMs: undefined,
      reloadBudgetMs: undefined,
      correctnessBoundMs: 10_000,
      timingsFile: undefined,
    });
  });

  it("take both bounds and the timings file from the environment", () => {
    expect(
      devLoopBounds({
        GRATOS_DEV_LATENCY_BUDGET_MS: "1",
        GRATOS_DEV_RELOAD_BUDGET_MS: "0.5",
        GRATOS_DEV_CORRECTNESS_BOUND_MS: "2.5",
        GRATOS_DEV_TIMINGS_FILE: "/tmp/timings.json",
      }),
    ).toEqual({
      latencyBudgetMs: 1,
      reloadBudgetMs: 0.5,
      correctnessBoundMs: 2.5,
      timingsFile: "/tmp/timings.json",
    });
    expect(
      devLoopBounds({ CI: "true", GRATOS_DEV_CORRECTNESS_BOUND_MS: "1" }).correctnessBoundMs,
    ).toBe(1);
  });

  it.each(["0", "-1", "1e3", "abc", "Infinity", " 5"])("reject a bound of %j", (raw) => {
    expect(() => devLoopBounds({ GRATOS_DEV_CORRECTNESS_BOUND_MS: raw })).toThrow(
      /GRATOS_DEV_CORRECTNESS_BOUND_MS must be a positive number of milliseconds/,
    );
  });
});

const reloads = (...ms: ReadonlyArray<number>): Array<DevLoopTiming> =>
  ms.map((value, index) => ({ name: `reload ${String(index)}`, ms: value, kind: "reload" }));

describe("dev-loop budgets", () => {
  it("bound the median of each kind, so one delayed save does not fail the run", () => {
    const timings = [
      ...reloads(80, 95, 620, 90, 85, 100),
      { name: "restart", ms: 650, kind: "restart" as const },
    ];
    expect(medianMs(timings, "reload")).toBe(92.5);
    expect(medianMs(timings, "restart")).toBe(650);
    expect(budgetMisses(timings, devLoopBounds({}))).toEqual([]);
  });

  it("fail when the median is over its budget, kind by kind", () => {
    const timings = [
      ...reloads(300, 280, 90),
      { name: "restart", ms: 2500, kind: "restart" as const },
    ];
    expect(medianMs(reloads(300, 280, 90), "reload")).toBe(280);
    expect(budgetMisses(timings, devLoopBounds({}))).toEqual([
      "the median reload took 280 ms, over its 250 ms budget",
      "the median restart took 2500 ms, over its 2000 ms budget",
    ]);
  });

  it("assert nothing in CI, or for a kind with no timings", () => {
    expect(budgetMisses(reloads(5000), devLoopBounds({ CI: "true" }))).toEqual([]);
    expect(medianMs([], "restart")).toBeUndefined();
    expect(budgetMisses(reloads(90), devLoopBounds({}))).toEqual([]);
  });
});

describe("each save's cap", () => {
  it("is four times its kind's budget, at least 1.5 s, when CI is unset, and nothing in CI", () => {
    expect(SAVE_CAP_FACTOR).toBe(4);
    expect(SAVE_CAP_FLOOR_MS).toBe(1500);
    expect(saveCapMs(devLoopBounds({}), "reload")).toBe(1500);
    expect(saveCapMs(devLoopBounds({}), "restart")).toBe(8000);
    expect(saveCapMs(devLoopBounds({ CI: "true" }), "reload")).toBeUndefined();
    expect(saveCapMs(devLoopBounds({ GRATOS_DEV_RELOAD_BUDGET_MS: "500" }), "reload")).toBe(2000);
  });
});
